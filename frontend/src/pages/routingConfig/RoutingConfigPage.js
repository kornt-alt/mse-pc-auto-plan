// Routing & Machine Configuration — port จาก routing_config_screen.dart
// ค้นหา model → มุมมองเดียว Flow > Step > เครื่อง + กระดานงานด่วน (missing-models) + wizard สร้าง model
// FIX: รายชื่อเครื่องดึงจาก /production/machines (Flutter เดิม hardcode 8 ตัว)
//
// การแสดงผลถูกรื้อจาก "สองตารางวางข้างกัน" (Routing ซ้าย / Machine ขวา ที่ต้องกวาดตาจับคู่
// flow_index+step_index เอง) มาเป็น tree เดียว — ตรรกะการรวมอยู่ใน routingTree.js (pure)
// และการวาดอยู่ใน RoutingTreeView.js
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Container,
  Card,
  Table,
  Button,
  Form,
  InputGroup,
  Badge,
  Spinner,
  Modal,
  ListGroup,
  ButtonGroup,
} from 'react-bootstrap';
import { apiCall } from '../../api/client';
import PageHeader from '../../components/shared/PageHeader';
import Toolbar from '../../components/shared/Toolbar';
import ConfirmModal from '../../components/shared/ConfirmModal';
import ToastHost, { useToast } from '../../components/shared/ToastHost';
import NewModelWizardDialog from './NewModelWizardDialog';
import RoutingTreeView from './RoutingTreeView';
import RoutingEditTable from './RoutingEditTable';
import { applyOrder, buildReorderPayload, moveFlow, moveStep } from './routingReorder';
import { buildRoutingTree, insertStepDefaults, primaryMachineOf } from './routingTree';
import {
  buildEditGroups,
  setEdit,
  countEditedRows,
  validateEdits,
  hasProblems,
  buildBulkPayload,
  stepsLeftWithNoMachine,
  sharedJigWarnings,
  flowLabel,
  stepLabel,
} from './routingEdits';
import {
  EditRoutingDialog,
  EditMachineDialog,
  InsertStepDialog,
  InsertAltDialog,
  AddFlowDialog,
  DeleteFlowDialog,
  BulkSetupGroupDialog,
  ConfirmDeleteDialog,
} from './RoutingDialogs';

const RECENT_KEY = 'routingConfig.recentModels';
const RECENT_MAX = 8;

const readRecents = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY));
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

const RoutingConfigPage = () => {
  const [searchInput, setSearchInput] = useState('');
  const [searchModel, setSearchModel] = useState('');
  const [routing, setRouting] = useState([]);
  const [machine, setMachine] = useState([]);
  const [wipRefs, setWipRefs] = useState(0);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);

  const [missingModels, setMissingModels] = useState([]);
  const [showUrgent, setShowUrgent] = useState(false);
  const [machines, setMachines] = useState([]);
  const [jigs, setJigs] = useState([]);

  // autocomplete
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggest, setShowSuggest] = useState(false);
  const [recents, setRecents] = useState(readRecents);
  const blurTimer = useRef(null);

  const { toast, showToast, hideToast } = useToast();
  const onSaved = useCallback(
    (msg) => {
      showToast(msg);
    },
    [showToast]
  );
  const onError = useCallback((msg) => showToast(msg, 'danger'), [showToast]);

  // MFG เข้าหน้านี้ได้ (readRoles มี MFG) แต่ mutation ทุกตัวเป็น ADMIN/PLANNER —
  // ซ่อนปุ่มไม่ให้กดแล้วเจอ 403 (backend ยังเป็นด่านจริง อันนี้แค่มารยาทฝั่ง UI เหมือนหน้า Calendar)
  const currentUser = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('user')); } catch { return null; }
  }, []);
  const canEdit = !!currentUser && ['ADMIN', 'PLANNER'].includes(currentUser.role);

  // dialog state: {type, payload}
  const [dialog, setDialog] = useState(null);
  const [showWizard, setShowWizard] = useState(false);
  const [confirm, setConfirm] = useState(null); // {title, message, run} — ของ ConfirmDeleteDialog
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [ask, setAsk] = useState(null); // {title, body, confirmLabel, variant, onConfirm} — ConfirmModal

  const closeDialog = useCallback(() => setDialog(null), []);

  const tree = useMemo(() => buildRoutingTree(routing, machine), [routing, machine]);
  const flows = useMemo(() => tree.flows.map((f) => f.flowIndex), [tree]);

  // ===== โหมดตารางแก้ในช่องได้เลย =====
  // 'edit'   = แก้ค่า (ชื่อขั้น / เครื่อง / เวลา / จิ๊ก / เปิด-ปิด) หลายแถวแล้วบันทึกครั้งเดียว
  // 'manage' = จัดการลำดับและโครงสร้าง (เพิ่ม-ลบ-เลื่อน) ซึ่งยังต้องทำทีละรายการ
  //            เพราะแต่ละอย่างขยับเลขกำกับของสองตารางพร้อมกัน
  const [mode, setMode] = useState('edit');
  const [edits, setEdits] = useState({});
  const [saving, setSaving] = useState(false);
  const [order, setOrder] = useState(null); // ลำดับที่จัดค้างไว้ในโหมดจัดการลำดับ (routingReorder.js) — null = ไม่มี
  const orderedTree = useMemo(() => applyOrder(tree, order), [tree, order]);

  const { groups, orphanGroup } = useMemo(() => buildEditGroups(tree), [tree]);
  const editCount = countEditedRows(edits);
  const problems = useMemo(
    () => validateEdits(groups, orphanGroup, edits),
    [groups, orphanGroup, edits]
  );

  const handleCellEdit = useCallback((key, field, value, original) => {
    setEdits((prev) => setEdit(prev, key, field, value, original));
  }, []);

  // ===== fetch =====
  const fetchMissing = useCallback(() => {
    apiCall('/routing/missing-models')
      .then((res) => setMissingModels(Array.isArray(res) ? res : []))
      .catch(() => setMissingModels([]));
  }, []);

  useEffect(() => {
    fetchMissing();
    apiCall('/production/machines')
      .then((res) => setMachines(res.data || []))
      .catch(() => setMachines([]));
    // ทะเบียน jig สำหรับดรอปดาวน์ในไดอะล็อก — ตาราง jig_master สร้างด้วย DDL รันมือ
    // ยังไม่มีก็ไม่เป็นไร ช่อง Jig จะกลับไปเป็นช่องพิมพ์เปล่าเหมือนเดิม
    apiCall('/jig')
      .then((res) => setJigs(Array.isArray(res) ? res : []))
      .catch(() => setJigs([]));
  }, [fetchMissing]);

  const pushRecent = useCallback((model) => {
    setRecents((prev) => {
      const next = [model, ...prev.filter((m) => m !== model)].slice(0, RECENT_MAX);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* โควตาเต็ม — ไม่เป็นไร */ }
      return next;
    });
  }, []);

  const runSearch = useCallback(async (model) => {
    const q = String(model || '').trim();
    setShowSuggest(false);
    // ข้อมูลกำลังจะถูกโหลดใหม่ — ช่องที่ค้างอยู่จะอ้างถึงแถวชุดเก่า ต้องล้างทิ้งเสมอ
    // (ตัวที่กันไม่ให้ของหายโดยไม่ตั้งใจคือคำถามยืนยันใน switchMode ไม่ใช่บรรทัดนี้)
    setEdits({});
    setOrder(null);
    if (!q) {
      setHasSearched(false);
      setRouting([]);
      setMachine([]);
      setWipRefs(0);
      setSearchModel('');
      return;
    }
    setLoading(true);
    setHasSearched(true);
    setSearchModel(q);
    try {
      const res = await apiCall(`/routing_machine_config?model=${encodeURIComponent(q)}`);
      setRouting(res.routing || []);
      setMachine(res.machine || []);
      setWipRefs(res.wip_refs || 0);
      if ((res.routing || []).length > 0) pushRecent(q);
    } catch (err) {
      setRouting([]);
      setMachine([]);
      setWipRefs(0);
      showToast(err.message, 'danger');
    } finally {
      setLoading(false);
    }
  }, [showToast, pushRecent]);

  // ลิงก์จากหน้า "ตรวจ CT ข้ามรุ่น" (/routing-config?model=XXX) — เปิดรุ่นนั้นให้ทันทีครั้งเดียวตอนเข้าหน้า
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get('model');
    if (m) {
      setSearchInput(m);
      runSearch(m);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ===== autocomplete: /routing/search-master (LIKE model หรือ description) =====
  // ⚠️ endpoint นั้นคืนเฉพาะ model ที่ **มี** routing อยู่แล้ว ซึ่งตัด model ที่คนอยากมาสร้าง routing
  // ให้ทิ้งพอดี — จึงเอา missingModels (โหลดไว้แล้ว) มาผสมฝั่ง client แล้วติดป้ายให้
  useEffect(() => {
    const kw = searchInput.trim();
    if (!kw) {
      setSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      apiCall(`/routing/search-master?keyword=${encodeURIComponent(kw)}`)
        .then((res) => setSuggestions(Array.isArray(res) ? res : []))
        .catch(() => setSuggestions([]));
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  const suggestList = useMemo(() => {
    const kw = searchInput.trim().toLowerCase();
    const withRouting = suggestions.map((s) => ({ ...s, hasRouting: true }));
    const seen = new Set(withRouting.map((s) => s.model));
    // missingModels อาจเป็นลิสต์ว่างอย่างถูกต้อง (ควิร์ก NOT IN + NULL ที่ backend คงไว้ 1:1)
    const withoutRouting = (missingModels || [])
      .filter((m) => !seen.has(m.model))
      .filter((m) => {
        if (!kw) return true;
        return (
          String(m.model || '').toLowerCase().includes(kw) ||
          String(m.description || '').toLowerCase().includes(kw)
        );
      })
      .map((m) => ({ ...m, hasRouting: false }));
    return [...withRouting, ...withoutRouting].slice(0, 12);
  }, [suggestions, missingModels, searchInput]);

  const pickSuggestion = useCallback(
    (model) => {
      setSearchInput(model);
      setShowSuggest(false);
      runSearch(model);
    },
    [runSearch]
  );

  // เมนูแนะนำปิดตอน blur แต่ต้องหน่วงก่อน ไม่งั้นคลิกรายการไม่ติด (blur มาก่อน click)
  const handleBlur = useCallback(() => {
    blurTimer.current = setTimeout(() => setShowSuggest(false), 150);
  }, []);
  const handleFocus = useCallback(() => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    setShowSuggest(true);
  }, []);
  useEffect(() => () => { if (blurTimer.current) clearTimeout(blurTimer.current); }, []);

  // refresh หลัง mutation: ค้นซ้ำ model เดิม + โหลดกระดานงานด่วนใหม่
  const refresh = useCallback(() => {
    if (searchModel) runSearch(searchModel);
    fetchMissing();
  }, [searchModel, runSearch, fetchMissing]);

  const afterMutation = useCallback(
    (msg) => {
      onSaved(msg);
      closeDialog();
      refresh();
    },
    [onSaved, closeDialog, refresh]
  );

  const clearSearch = () => {
    setEdits({});
    setOrder(null);
    setSearchInput('');
    setSearchModel('');
    setHasSearched(false);
    setRouting([]);
    setMachine([]);
    setWipRefs(0);
  };

  // ===== delete (routing step / machine) ผ่าน confirm modal =====
  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      await confirm.run();
      onSaved(confirm.successMsg || 'ลบสำเร็จ');
      setConfirm(null);
      refresh();
    } catch (err) {
      onError(err.message);
    } finally {
      setConfirmBusy(false);
    }
  };

  const askDeleteRouting = useCallback(
    (step) =>
      setConfirm({
        title: 'ลบ Step',
        message: `ยืนยันลบ Step "${step.stepName}" (Flow ${step.flowIndex}, Step ${step.stepIndex})? เครื่องของ Step นี้จะถูกลบด้วย`,
        successMsg: 'ลบ Step แล้ว',
        run: () => apiCall(`/routing_config/${step.id}`, { method: 'DELETE' }),
      }),
    []
  );

  const askDeleteMachine = useCallback(
    (mc) =>
      setConfirm({
        title: 'ลบเครื่อง',
        message: `ยืนยันลบเครื่อง "${mc.machine}" (Flow ${mc.flowIndex}, Step ${mc.stepIndex}, Alt ${mc.altIndex})?`,
        successMsg: 'ลบเครื่องแล้ว',
        run: () => apiCall(`/machine_config/${mc.id}`, { method: 'DELETE' }),
      }),
    []
  );

  // ===== เปิด/ปิดเครื่อง (is_active) =====
  // "เครื่องนี้ทำโมเดลนี้ไม่ได้ถาวร" — คนละเรื่องกับเครื่องเสียชั่วคราว (นั่นใช้ปฏิทิน = 0)
  // ถามยืนยันเฉพาะตอนปิด เพราะปิดแล้วแผนจะเลิกใช้เครื่องนี้ทันทีตั้งแต่ Replan ครั้งถัดไป
  const handleToggleActive = useCallback(
    (mc) => {
      if (mc.isActive) {
        setConfirm({
          title: 'ปิดใช้งานเครื่อง',
          message:
            `ยืนยันปิดใช้งาน "${mc.machine}" สำหรับ Model ${searchModel}?\n\n`
            + 'ระบบจะไม่วางแผนงานของโมเดลนี้ลงเครื่องดังกล่าวอีก (ค่า Cycle/Setup/Jig ยังถูกเก็บไว้ '
            + 'เปิดกลับได้ทุกเมื่อ) — ใช้กับกรณี "เครื่องนี้ทำโมเดลนี้ไม่ได้ถาวร" เท่านั้น '
            + 'ถ้าเป็นเครื่องเสียชั่วคราว ให้ตั้งเวลาว่างเป็น 0 ที่หน้า Calendar แทน',
          successMsg: 'ปิดใช้งานเครื่องแล้ว',
          run: () => apiCall(`/machine_config/${mc.id}/active`, {
            method: 'PUT',
            body: JSON.stringify({ is_active: false }),
          }),
        });
        return;
      }
      apiCall(`/machine_config/${mc.id}/active`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: true }),
      })
        .then(() => {
          onSaved('เปิดใช้งานเครื่องแล้ว');
          refresh();
        })
        .catch((err) => onError(err.message));
    },
    [searchModel, onSaved, onError, refresh]
  );

  // ===== บันทึกตารางแก้ในช่อง (PUT /routing_machine_config/bulk_edit) =====
  const doBulkSave = useCallback(async () => {
    setSaving(true);
    try {
      const payload = buildBulkPayload(searchModel, groups, orphanGroup, edits);
      const res = await apiCall('/routing_machine_config/bulk_edit', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      // ล้างช่องที่ค้างก่อน refresh — ไม่งั้นค่าที่บันทึกไปแล้วยังขึ้นสีเหลืองอยู่
      setEdits({});
      onSaved(res.message || 'บันทึกแล้ว');
      refresh();
    } catch (err) {
      // ไม่ล้าง edits เมื่อพัง — ผู้ใช้จะได้แก้ต่อจากที่ค้างไว้แทนที่จะพิมพ์ใหม่ทั้งหมด
      onError(err.message);
    } finally {
      setSaving(false);
    }
  }, [searchModel, groups, orphanGroup, edits, onSaved, onError, refresh]);

  // ถามยืนยันเมื่อการบันทึกจะเปลี่ยนเลขคณิตของแผน ไม่ใช่แค่ป้ายชื่อ:
  //   - ปิดเครื่องจนบางขั้นไม่เหลือเครื่องเลย (backend ตอบ 400 อยู่แล้ว บอกก่อนกดจะดีกว่า)
  //   - ผูก jig เดียวกันให้หลายแถว → getSmartSetupTime คิดเวลา setup แบบสั้นให้งานที่ติดกัน
  const handleBulkSave = useCallback(() => {
    const empty = stepsLeftWithNoMachine(groups, edits);
    if (empty.length > 0) {
      const list = empty
        .map((g) => `${flowLabel(g.flowPos)} · ${stepLabel(g.stepPos)} (${g.stepName || 'ไม่มีชื่อ'})`)
        .join('\n');
      setAsk({
        title: 'บันทึกไม่ได้',
        body:
          'ขั้นตอนต่อไปนี้จะไม่เหลือเครื่องที่ใช้งานได้เลย:\n\n' + list
          + '\n\nแต่ละขั้นต้องมีเครื่องอย่างน้อย 1 เครื่อง — เปิดเครื่องคืนอย่างน้อยหนึ่งตัวก่อน',
        confirmLabel: 'เข้าใจแล้ว',
        variant: 'danger',
        onConfirm: () => {},
      });
      return;
    }

    const shared = sharedJigWarnings(groups, orphanGroup, edits);
    if (shared.length > 0) {
      const list = shared
        .map((s) => `จิ๊ก ${s.jigId} → ${s.machines.join(', ')}`)
        .join('\n');
      setAsk({
        title: 'ยืนยันการบันทึก',
        body:
          'มีเครื่องที่กำลังจะใช้จิ๊กตัวเดียวกัน:\n\n' + list
          + '\n\nงานที่ใช้จิ๊กเดียวกันและลงเครื่องเดียวกันติดกัน ระบบจะคิดเวลาตั้งเครื่องแบบสั้น '
          + '(ค่า minor setup ในหน้าตั้งค่า) — เลือกแบบนี้เมื่อของจริงไม่ต้องเปลี่ยนจิ๊กเท่านั้น '
          + 'ถ้าหน้างานยังต้องเปลี่ยนจิ๊กอยู่ แผนจะสั้นกว่าความจริง',
        confirmLabel: 'บันทึกเลย',
        variant: 'warning',
        onConfirm: doBulkSave,
      });
      return;
    }

    doBulkSave();
  }, [groups, orphanGroup, edits, doBulkSave]);

  const discardEdits = useCallback(() => {
    setAsk({
      title: 'ยกเลิกการแก้ไข',
      body: `ทิ้งการแก้ที่ยังไม่บันทึก ${editCount} รายการ?`,
      confirmLabel: 'ทิ้งเลย',
      variant: 'danger',
      onConfirm: () => setEdits({}),
    });
  }, [editCount]);

  // สลับไปโหมดจัดการลำดับทั้งที่ยังมีของค้าง = ของหายเงียบ ๆ (ปุ่มเพิ่ม/ลบในโหมดนั้นยิง API ทันทีแล้ว refresh)
  // ลำดับที่จัดค้างไว้จะหายเมื่อออกไปทำอย่างอื่น — ถามก่อนเสมอ
  const leaveOrder = (go) => {
    if (!order) { go(); return; }
    setAsk({
      title: 'ยังไม่ได้บันทึกลำดับ',
      body: 'ลำดับที่จัดไว้จะหายไป — กดยกเลิกเพื่อกลับไปบันทึกก่อน',
      confirmLabel: 'ทิ้งลำดับที่จัดไว้',
      variant: 'danger',
      onConfirm: () => { setOrder(null); go(); },
    });
  };

  const switchMode = useCallback(
    (next) => {
      if (next === mode) return;
      if (next === 'manage' && editCount > 0) {
        setAsk({
          title: 'ยังมีการแก้ที่ไม่ได้บันทึก',
          body:
            `มี ${editCount} รายการที่แก้ค้างไว้ — โหมดจัดการลำดับจะโหลดข้อมูลใหม่ทุกครั้งที่กดปุ่ม `
            + 'การแก้ที่ค้างอยู่จะหายไป\n\nกดบันทึกก่อนสลับโหมด หรือยืนยันเพื่อทิ้ง',
          confirmLabel: 'ทิ้งแล้วสลับ',
          variant: 'danger',
          onConfirm: () => {
            setEdits({});
            setMode(next);
          },
        });
        return;
      }
      setMode(next);
    },
    [mode, editCount]
  );

  // ===== จัดลำดับ: ลาก/▲▼ แก้เฉพาะในหน้าจอ แล้วบันทึกครั้งเดียว (POST /routing_config/reorder) =====
  const handleMoveStep = useCallback(
    (step, to) => setOrder((o) => moveStep(tree, o, step.flowIndex, step.id, to)), [tree]);
  const handleMoveFlow = useCallback((flowIndex, to) => setOrder((o) => moveFlow(tree, o, flowIndex, to)), [tree]);

  const sendOrder = async (dryRun) => {
    setSaving(true);
    try {
      return await apiCall('/routing_config/reorder', {
        method: 'POST',
        body: JSON.stringify({ ...buildReorderPayload(searchModel, tree, order), dry_run: dryRun }),
      });
    } catch (err) {
      onError(err.message); // ไม่ล้างลำดับที่จัดไว้ — กดบันทึกใหม่ได้
      return null;
    } finally {
      setSaving(false);
    }
  };

  const doSaveOrder = async () => {
    const res = await sendOrder(false);
    if (!res) return;
    const n = res.wip_changes.length;
    onSaved(`บันทึกลำดับแล้ว${n ? ` · ปรับจุดเริ่มงานค้าง ${n} ใบ` : ''} — กด Replan ที่หน้า Orders เพื่ออัปเดตแผน`);
    refresh();
  };

  // ถามก่อนเฉพาะเมื่อมี order ที่จุดเริ่มจะเปลี่ยน
  const handleSaveOrder = async () => {
    const res = await sendOrder(true);
    if (!res) return;
    const list = res.wip_changes;
    if (list.length === 0) { doSaveOrder(); return; }
    setAsk({
      title: `บันทึกลำดับใหม่ — ปรับงานค้าง ${list.length} ใบ`,
      body:
        'ระบบจะปรับจุดเริ่มของ order ให้ตรงกับลำดับใหม่ โดยเริ่มที่ขั้นแรกสุดที่ยังไม่ได้ทำ:\n\n'
        + list.slice(0, 10).map((c) => `${c.batch}: ${c.from_step === c.to_step ? `เริ่มที่ ${c.to_step} เหมือนเดิม (ตำแหน่งเปลี่ยน)` : `${c.from_step} → ${c.to_step}`}${c.redo?.length ? ` · ทำแล้วแต่ไปอยู่หลังจุดเริ่ม: ${c.redo.join(', ')}` : ''}`).join('\n')
        + (list.length > 10 ? `\n…และอีก ${list.length - 10} ใบ` : '')
        + (list.some((c) => c.redo?.length)
          ? '\n\nขั้นที่ทำแล้วแต่ไปอยู่หลังจุดเริ่ม ถ้าไม่มียอดผลิตในระบบ แผนจะวางขั้นนั้นซ้ำ' : ''),
      confirmLabel: 'บันทึกลำดับ',
      variant: 'warning',
      onConfirm: doSaveOrder,
    });
  };

  // ===== เปิด dialog จาก tree (พร้อมค่าตั้งต้นของ flow/step ที่กด) =====
  const handleAddStep = useCallback(
    (flow) => setDialog({ type: 'insertStep', defaults: insertStepDefaults(flow) }),
    []
  );
  const handleAddAlt = useCallback(
    (step) => setDialog({ type: 'insertAlt', step, primary: primaryMachineOf(step) }),
    []
  );
  const handleEditStep = useCallback((step) => setDialog({ type: 'editRouting', row: step.row }), []);
  const handleEditMachine = useCallback((mc) => setDialog({ type: 'editMachine', row: mc.row }), []);
  const handleDeleteFlow = useCallback(
    (flowIndex) => setDialog({ type: 'deleteFlow', flowIndex }),
    []
  );

  // ===== แจ้ง Engineer จากกระดานงานด่วน =====
  const notifyEngineer = async (modelName) => {
    try {
      const res = await apiCall('/alert/missing-routing', {
        method: 'POST',
        // ไม่มี batch อ้างอิงจากกระดานงานด่วน — backend จะใส่ข้อความ "ไม่ระบุ Batch" ให้เอง
        body: JSON.stringify({ batch_id: null, model_name: modelName }),
      });
      showToast(res.message || 'ส่งอีเมลแจ้ง Engineer แล้ว');
    } catch (err) {
      showToast(err.message, 'danger');
    }
  };

  const showEmptySuggest = !searchInput.trim();

  return (
    <Container fluid className="pb-4">
      <PageHeader
        icon="bi-signpost-split"
        title="Routing Config"
        subtitle="ขั้นตอนการผลิตและเครื่องจักรที่ใช้ได้ของแต่ละ Model"
        actions={
          missingModels.length > 0 && (
            <Button variant="outline-danger" onClick={() => setShowUrgent(true)}>
              <i className="bi bi-exclamation-triangle-fill me-1" aria-hidden="true" />
              งานด่วน
              <Badge bg="danger" pill className="ms-1">
                {missingModels.length}
              </Badge>
            </Button>
          )
        }
      />

      {/* ===== toolbar ===== */}
      <Toolbar>
        <div style={{ position: 'relative', width: 360 }}>
          <InputGroup>
            <Form.Control
              placeholder="ค้นหา Model หรือ Description เช่น KT161..."
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setShowSuggest(true);
              }}
              onFocus={handleFocus}
              onBlur={handleBlur}
              onKeyDown={(e) => {
                if (e.key === 'Enter') leaveOrder(() => runSearch(searchInput));
                if (e.key === 'Escape') setShowSuggest(false);
              }}
              aria-label="ค้นหา Model"
            />
            <Button className="btn-mse" onClick={() => leaveOrder(() => runSearch(searchInput))}>
              <i className="bi bi-search me-1" aria-hidden="true" />
              ค้นหา
            </Button>
          </InputGroup>

          {showSuggest && (suggestList.length > 0 || (showEmptySuggest && recents.length > 0)) && (
            <ListGroup
              className="shadow-sm"
              style={{ position: 'absolute', zIndex: 1050, width: '100%', maxHeight: 320, overflowY: 'auto' }}
            >
              {showEmptySuggest && recents.length > 0 && (
                <>
                  <ListGroup.Item disabled className="py-1 small text-muted">
                    เปิดล่าสุด
                  </ListGroup.Item>
                  {recents.map((m) => (
                    <ListGroup.Item action key={`recent-${m}`} onClick={() => leaveOrder(() => pickSuggestion(m))}>
                      <i className="bi bi-clock-history me-2 text-muted" aria-hidden="true" />
                      {m}
                    </ListGroup.Item>
                  ))}
                </>
              )}
              {suggestList.map((s) => (
                <ListGroup.Item action key={s.model} onClick={() => leaveOrder(() => pickSuggestion(s.model))}>
                  <div className="d-flex justify-content-between align-items-center gap-2">
                    <span>
                      <span className="fw-bold">{s.model}</span>
                      {s.description ? (
                        <span className="text-muted small ms-2">{s.description}</span>
                      ) : null}
                    </span>
                    {!s.hasRouting && <span className="chip chip-warn">ยังไม่มี Routing</span>}
                  </div>
                </ListGroup.Item>
              ))}
            </ListGroup>
          )}
        </div>

        {canEdit && (
          <Button variant="success" disabled={!!order} onClick={() => setShowWizard(true)}>
            <i className="bi bi-plus-lg me-1" aria-hidden="true" />
            เพิ่ม Model ใหม่
          </Button>
        )}
        {searchModel && (
          <>
            {canEdit && (
              <>
                <Button size="sm" variant="outline-primary" disabled={!!order} onClick={() => setDialog({ type: 'setup' })}>
                  Setup Group
                </Button>
                <Button size="sm" variant="outline-success" disabled={!!order} onClick={() => setDialog({ type: 'addFlow' })}>
                  <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Flow
                </Button>
              </>
            )}
            <Button variant="outline-secondary" onClick={() => leaveOrder(clearSearch)}>
              <i className="bi bi-x-lg me-1" aria-hidden="true" />
              ล้างค่า
            </Button>
            <Button variant="outline-secondary" onClick={() => leaveOrder(refresh)} title="รีเฟรช" aria-label="รีเฟรช">
              <i className="bi bi-arrow-clockwise" aria-hidden="true" />
            </Button>
          </>
        )}
      </Toolbar>

      {loading && (
        <div className="text-center my-3">
          <Spinner animation="border" className="text-mse" />
        </div>
      )}

      {/* ===== กระดานงานด่วน (เมื่อยังไม่ค้นหา) ===== */}
      {!hasSearched && !loading && missingModels.length > 0 && (
        <Card className="mb-4 border-danger" style={{ maxWidth: 900 }}>
          <Card.Header className="bg-danger text-white fw-bold">
            <i className="bi bi-exclamation-triangle-fill me-2" aria-hidden="true" />
            งานด่วน: Model ที่ยังไม่มี Routing Master ({missingModels.length})
          </Card.Header>
          <Card.Body className="p-0">
            <Table hover className="mb-0 align-middle">
              <thead className="table-light">
                <tr>
                  <th>Model</th>
                  <th>Description</th>
                  <th className="text-end">จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {missingModels.map((m) => (
                  <tr key={m.model}>
                    <td className="fw-bold">{m.model}</td>
                    <td className="text-muted">{m.description || '-'}</td>
                    <td className="text-end">
                      <Button
                        size="sm"
                        variant="success"
                        className="me-1"
                        onClick={() => {
                          setSearchInput(m.model);
                          runSearch(m.model);
                        }}
                      >
                        จัดการ Master
                      </Button>
                      <Button size="sm" variant="outline-danger" onClick={() => notifyEngineer(m.model)}>
                        <i className="bi bi-envelope me-1" aria-hidden="true" />
                        แจ้ง Engineer
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card.Body>
        </Card>
      )}

      {/* ===== ผลค้นหา ===== */}
      {hasSearched && !loading && routing.length === 0 && machine.length === 0 && (
        <div className="empty-state">
          <i className="bi bi-search" aria-hidden="true" />
          <div className="fw-bold text-danger">ไม่พบ Model &quot;{searchModel}&quot; ในระบบ</div>
          {canEdit && (
            <div className="small">กดปุ่ม &quot;เพิ่ม Model ใหม่&quot; เพื่อสร้าง Routing</div>
          )}
        </div>
      )}

      {hasSearched && !loading && (routing.length > 0 || machine.length > 0) && (
        <>
          <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
            <span className="fw-bold text-mse" style={{ fontSize: '1.05rem' }}>
              {searchModel}
            </span>
            <span className="chip chip-muted">
              {tree.flows.length} สายการผลิต · {groups.length} ขั้นตอน
            </span>
            {!canEdit && <span className="chip chip-info">ดูอย่างเดียว</span>}

            {/* สองโหมด: แก้ค่าหลายแถวพร้อมกัน กับ จัดการลำดับทีละรายการ */}
            <ButtonGroup size="sm" className="ms-auto">
              <Button
                variant={mode === 'edit' ? 'primary' : 'outline-secondary'}
                onClick={() => leaveOrder(() => switchMode('edit'))}
              >
                <i className="bi bi-pencil-square me-1" aria-hidden="true" />
                แก้ค่า
              </Button>
              <Button
                variant={mode === 'manage' ? 'primary' : 'outline-secondary'}
                onClick={() => switchMode('manage')}
              >
                <i className="bi bi-list-ol me-1" aria-hidden="true" />
                จัดการลำดับ
                {editCount > 0 && (
                  <Badge bg="warning" text="dark" pill className="ms-1">{editCount}</Badge>
                )}
              </Button>
            </ButtonGroup>
          </div>

          {mode === 'edit' ? (
            <>
              {/* แถบบันทึกติดบนสุด — ต้องเห็นตัวนับได้ตลอดโดยไม่ต้องเลื่อนกลับขึ้นมา */}
              {canEdit && (
                <div
                  className="d-flex align-items-center gap-2 flex-wrap mb-2 py-2 px-2 bg-body border rounded"
                  style={{ position: 'sticky', top: 0, zIndex: 3 }}
                >
                  <span className="small text-muted">
                    แก้ค่าในช่องได้เลย ช่องที่แก้จะขึ้นสีเหลืองจนกว่าจะกดบันทึก
                  </span>
                  <div className="ms-auto d-flex align-items-center gap-2">
                    {hasProblems(problems) && (
                      <span className="chip chip-ng">มีช่องที่กรอกไม่ถูกต้อง</span>
                    )}
                    <Button
                      size="sm"
                      variant="outline-secondary"
                      disabled={editCount === 0 || saving}
                      onClick={discardEdits}
                    >
                      ยกเลิกการแก้ไข
                    </Button>
                    <Button
                      size="sm"
                      className="btn-mse"
                      disabled={editCount === 0 || saving || hasProblems(problems)}
                      onClick={handleBulkSave}
                    >
                      {saving ? (
                        <Spinner animation="border" size="sm" className="me-1" />
                      ) : (
                        <i className="bi bi-save me-1" aria-hidden="true" />
                      )}
                      บันทึก {editCount > 0 ? `${editCount} รายการที่แก้` : ''}
                    </Button>
                  </div>
                </div>
              )}

              <RoutingEditTable
                groups={groups}
                orphanGroup={orphanGroup}
                edits={edits}
                problems={problems}
                machines={machines}
                jigs={jigs}
                canEdit={canEdit}
                onEdit={handleCellEdit}
              />

              {canEdit && (
                <p className="small text-muted">
                  ต้องการเพิ่ม / ลบ / สลับลำดับขั้นตอน หรือแก้เลขกำกับของแถวที่ยังไม่ผูกขั้นตอน?
                  กด <strong>จัดการลำดับ</strong> ด้านบน
                </p>
              )}
            </>
          ) : (
            <>
            {canEdit && (
              <div
                className="d-flex align-items-center gap-2 flex-wrap mb-2 py-2 px-2 bg-body border rounded"
                style={{ position: 'sticky', top: 0, zIndex: 3 }}
              >
                <span className="small text-muted">
                  ลากที่ <i className="bi bi-grip-vertical" aria-hidden="true" /> หรือกดลูกศรเพื่อจัดลำดับ
                  {order ? ' — บันทึกหรือยกเลิกก่อนจึงจะเพิ่ม/ลบ/แก้อย่างอื่นได้' : ' แล้วค่อยบันทึกครั้งเดียว'}
                </span>
                <div className="ms-auto d-flex align-items-center gap-2">
                  {order && <span className="chip chip-warn">ลำดับยังไม่บันทึก</span>}
                  <Button size="sm" variant="outline-secondary" disabled={!order || saving} onClick={() => setOrder(null)}>
                    ยกเลิก
                  </Button>
                  <Button size="sm" className="btn-mse" disabled={!order || saving} onClick={handleSaveOrder}>
                    {saving
                      ? <Spinner animation="border" size="sm" className="me-1" />
                      : <i className="bi bi-save me-1" aria-hidden="true" />}
                    บันทึกลำดับ
                  </Button>
                </div>
              </div>
            )}
            <RoutingTreeView
              tree={orderedTree}
              pending={!!order || saving}
              model={searchModel}
              canEdit={canEdit}
              wipRefs={wipRefs}
              onMoveStep={handleMoveStep}
              onMoveFlow={handleMoveFlow}
              onAddStep={handleAddStep}
              onDeleteFlow={handleDeleteFlow}
              onEditStep={handleEditStep}
              onDeleteStep={askDeleteRouting}
              onAddAlt={handleAddAlt}
              onEditMachine={handleEditMachine}
              onDeleteMachine={askDeleteMachine}
              onToggleActive={handleToggleActive}
            />
            </>
          )}
        </>
      )}

      {/* ===== dialogs ===== */}
      <EditRoutingDialog
        show={dialog?.type === 'editRouting'}
        row={dialog?.row}
        onHide={closeDialog}
        onSaved={afterMutation}
        onError={onError}
      />
      <EditMachineDialog
        show={dialog?.type === 'editMachine'}
        row={dialog?.row}
        machines={machines}
        jigs={jigs}
        onHide={closeDialog}
        onSaved={afterMutation}
        onError={onError}
      />
      <InsertStepDialog
        show={dialog?.type === 'insertStep'}
        model={searchModel}
        defaults={dialog?.defaults}
        machines={machines}
        jigs={jigs}
        onHide={closeDialog}
        onSaved={afterMutation}
        onError={onError}
      />
      <InsertAltDialog
        show={dialog?.type === 'insertAlt'}
        model={searchModel}
        step={dialog?.step}
        primary={dialog?.primary}
        machines={machines}
        jigs={jigs}
        onHide={closeDialog}
        onSaved={afterMutation}
        onError={onError}
      />
      <AddFlowDialog
        show={dialog?.type === 'addFlow'}
        model={searchModel}
        machines={machines}
        onHide={closeDialog}
        onSaved={afterMutation}
        onError={onError}
      />
      <DeleteFlowDialog
        show={dialog?.type === 'deleteFlow'}
        model={searchModel}
        flows={flows}
        defaultFlowIndex={dialog?.flowIndex}
        onHide={closeDialog}
        onSaved={afterMutation}
        onError={onError}
      />
      <BulkSetupGroupDialog
        show={dialog?.type === 'setup'}
        model={searchModel}
        onHide={closeDialog}
        onSaved={afterMutation}
        onError={onError}
      />
      <ConfirmDeleteDialog
        show={!!confirm}
        title={confirm?.title}
        message={confirm?.message}
        busy={confirmBusy}
        onHide={() => setConfirm(null)}
        onConfirm={runConfirm}
      />
      <ConfirmModal confirm={ask} onHide={() => setAsk(null)} />

      <NewModelWizardDialog
        show={showWizard}
        initialModelName={searchInput}
        machines={machines}
        onHide={() => setShowWizard(false)}
        onError={onError}
        onSuccess={(newName) => {
          setShowWizard(false);
          showToast('สร้าง Model ใหม่แล้ว');
          setSearchInput(newName);
          runSearch(newName);
          fetchMissing();
        }}
      />

      {/* ===== urgent summary modal (จาก toolbar) ===== */}
      <Modal show={showUrgent} onHide={() => setShowUrgent(false)} centered size="lg">
        <Modal.Header closeButton>
          <Modal.Title style={{ fontSize: '1.1rem' }} className="text-danger">
            <i className="bi bi-exclamation-triangle-fill me-2" aria-hidden="true" />
            งานด่วนจากฝ่ายวางแผน
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <p className="small text-muted">Model ที่ยังไม่มี Routing Master ({missingModels.length} รายการ)</p>
          <Table hover size="sm" className="align-middle">
            <tbody>
              {missingModels.map((m) => (
                <tr key={m.model}>
                  <td className="fw-bold">{m.model}</td>
                  <td className="text-muted small">{m.description || '-'}</td>
                  <td className="text-end">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setShowUrgent(false);
                        leaveOrder(() => pickSuggestion(m.model));
                      }}
                    >
                      จัดการ
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Modal.Body>
      </Modal>

      <ToastHost toast={toast} onClose={hideToast} />
    </Container>
  );
};

export default RoutingConfigPage;

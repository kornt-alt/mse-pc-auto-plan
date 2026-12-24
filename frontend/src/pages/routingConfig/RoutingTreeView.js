// RoutingTreeView.js — วาดมุมมองเดียว Flow > Step > เครื่อง (Alt) ของหน้า Routing Config
// ตรรกะทั้งหมดอยู่ใน routingTree.js (pure) ไฟล์นี้วาด + ส่ง event ขึ้น parent เท่านั้น
// (แบบเดียวกับ CalendarGrid.js ที่คู่กับ calendarMatrix.js)
//
// ⚠️ ชื่อไฟล์ต้องไม่ใช่ RoutingTree.js — ไฟล์ระบบของ Windows ไม่แยกตัวพิมพ์ใหญ่-เล็ก
// จะกลายเป็นไฟล์เดียวกับ routingTree.js แล้วเขียนทับกันเงียบ ๆ
import React, { useState, useCallback } from 'react';
import PropTypes from 'prop-types';
import { Card, Table, Button, Alert } from 'react-bootstrap';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  flowSummary, isLastMachineOfStep, canDeleteOrphan, isLastActiveOfStep,
} from './routingTree';
// ป้ายคำศัพท์ชุดเดียวกับตารางแก้ค่า — สองมุมมองต้องเรียกของสิ่งเดียวกันด้วยคำเดียวกัน
import { flowLabel, stepLabel, machineRoleLabel } from './routingEdits';

// ปุ่มไอคอนเล็ก — ทุกตัวต้องมี title + aria-label (กฎของโปรเจกต์)
const IconButton = ({ icon, label, variant, onClick, disabled }) => (
  <Button
    size="sm"
    variant="link"
    className={`p-0 me-3 icon-btn ${variant}`}
    title={label}
    aria-label={label}
    onClick={onClick}
    disabled={disabled}
  >
    <i className={`bi ${icon}`} aria-hidden="true" />
  </Button>
);

IconButton.propTypes = {
  icon: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  variant: PropTypes.string,
  onClick: PropTypes.func,
  disabled: PropTypes.bool,
};

// กล่องที่ลากได้ (Card ของ Flow / tbody ของ Step) — ลากได้เฉพาะที่ด้ามจับ ปุ่มอื่นในกล่องยังกดได้ปกติ
// children รับด้ามจับไปวางเอง · ปุ่ม ▲▼ เป็นทางของคีย์บอร์ด จึงไม่ต้องมี KeyboardSensor
const Sortable = ({ as: Tag, id, enabled, label, children, ...rest }) => {
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !enabled });
  const style = {
    // Translate ไม่ใช่ Transform — กล่องสูงไม่เท่ากัน ถ้ายืดตามขนาดตัวอื่นตัวหนังสือจะเบี้ยว
    transform: CSS.Translate.toString(transform),
    transition,
    ...(isDragging ? { opacity: 0.6, position: 'relative', zIndex: 2 } : {}),
  };
  const handle = enabled ? (
    <span
      ref={setActivatorNodeRef}
      {...listeners}
      className="text-muted me-2"
      style={{ cursor: 'grab', touchAction: 'none' }}
      title={label}
      data-testid={`drag-${id}`}
    >
      <i className="bi bi-grip-vertical" aria-hidden="true" />
    </span>
  ) : null;
  return <Tag ref={setNodeRef} style={style} {...rest}>{children(handle)}</Tag>;
};

Sortable.propTypes = {
  as: PropTypes.elementType.isRequired,
  id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
  enabled: PropTypes.bool,
  label: PropTypes.string,
  children: PropTypes.func.isRequired,
};

const SortList = ({ ids, onDrop, children }) => {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => { if (over && over.id !== active.id) onDrop(active.id, ids.indexOf(over.id)); }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
    </DndContext>
  );
};

SortList.propTypes = { ids: PropTypes.array.isRequired, onDrop: PropTypes.func.isRequired, children: PropTypes.node };

// ค่า default อยู่ใน parameter ไม่ใช่ defaultProps — React 19 ตัด defaultProps ของ function component ทิ้งแล้ว
const RoutingTreeView = ({
  tree,
  model = '',
  canEdit = false,
  wipRefs = 0,
  pending = false, // มีลำดับที่จัดค้างไว้ — ปิดปุ่มที่บันทึกทันที (โหลดข้อมูลใหม่แล้วลำดับที่ค้างจะหาย)
  onMoveStep,
  onMoveFlow,
  onAddStep,
  onDeleteFlow,
  onEditStep,
  onDeleteStep,
  onAddAlt,
  onEditMachine,
  onDeleteMachine,
  onToggleActive,
}) => {
  const [collapsed, setCollapsed] = useState(() => new Set());

  const toggleFlow = useCallback((flowIndex) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(flowIndex)) next.delete(flowIndex);
      else next.add(flowIndex);
      return next;
    });
  }, []);

  const { flows, orphanMachines } = tree;

  return (
    <>
      {wipRefs > 0 && (
        <Alert variant="info" className="py-2">
          <i className="bi bi-info-circle-fill me-2" aria-hidden="true" />
          Model นี้มี <strong>{wipRefs}</strong> batch ที่ตั้งจุดเริ่มงานค้างไว้ — ตอนบันทึกลำดับใหม่
          ระบบจะปรับจุดเริ่มตามให้ และแสดงรายการก่อนยืนยัน
        </Alert>
      )}

      <SortList ids={flows.map((f) => `flow-${f.flowIndex}`)} onDrop={(id, to) => onMoveFlow(Number(id.slice(5)), to)}>
      {flows.map((flow, flowPos) => {
        const { stepCount, machineCount } = flowSummary(flow);
        const isCollapsed = collapsed.has(flow.flowIndex);
        return (
          <Sortable
            as={Card}
            className="mb-3"
            key={flow.flowIndex}
            id={`flow-${flow.flowIndex}`}
            enabled={canEdit && flows.length > 1}
            label={`ลากเพื่อย้าย${flowLabel(flowPos + 1)}`}
          >
            {(flowHandle) => (<>
            <Card.Header className="d-flex justify-content-between align-items-center flex-wrap gap-2">
              <div className="d-flex align-items-center gap-2">
                {flowHandle}
                <Button
                  size="sm"
                  variant="link"
                  className="p-0 icon-btn text-secondary"
                  title={isCollapsed ? 'ขยายสายการผลิตนี้' : 'ย่อสายการผลิตนี้'}
                  aria-label={`${isCollapsed ? 'ขยาย' : 'ย่อ'}${flowLabel(flowPos + 1)}`}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleFlow(flow.flowIndex)}
                >
                  <i className={`bi ${isCollapsed ? 'bi-chevron-right' : 'bi-chevron-down'}`} aria-hidden="true" />
                </Button>
                <span className="fw-bold text-mse">{flowLabel(flowPos + 1)}</span>
                <span className="chip chip-muted">
                  {stepCount} ขั้นตอน · {machineCount} เครื่อง
                </span>
                {/* เลขดิบยังต้องอยู่ — orders.wip_flow_index ตรึง batch ไว้ด้วยเลขนี้
                    และการซ่อมแถวที่หลุดขั้นตอนก็ต้องอ้างเลขนี้ */}
                <span className="small text-muted num">(flow {flow.flowIndex})</span>
              </div>

              {canEdit && (
                <div className="d-flex align-items-center gap-1 flex-wrap">
                  <IconButton
                    icon="bi-arrow-up"
                    label={`เลื่อน${flowLabel(flowPos + 1)}ขึ้น`}
                    variant="text-secondary"
                    disabled={flowPos === 0}
                    onClick={() => onMoveFlow(flow.flowIndex, flowPos - 1)}
                  />
                  <IconButton
                    icon="bi-arrow-down"
                    label={`เลื่อน${flowLabel(flowPos + 1)}ลง`}
                    variant="text-secondary"
                    disabled={flowPos === flows.length - 1}
                    onClick={() => onMoveFlow(flow.flowIndex, flowPos + 1)}
                  />
                  <Button size="sm" variant="outline-success" disabled={pending} onClick={() => onAddStep(flow)}>
                    <i className="bi bi-plus-lg me-1" aria-hidden="true" />
                    ขั้นตอน
                  </Button>
                  <Button size="sm" variant="outline-danger" disabled={pending} onClick={() => onDeleteFlow(flow.flowIndex)}>
                    <i className="bi bi-trash me-1" aria-hidden="true" />
                    ลบสายนี้
                  </Button>
                </div>
              )}
            </Card.Header>

            {!isCollapsed && (
              <Card.Body className="p-0">
                <SortList ids={flow.steps.map((st) => st.id)} onDrop={(id, to) => onMoveStep(flow.steps.find((st) => st.id === id), to)}>
                <Table size="sm" hover className="mb-0 align-middle">
                  <thead className="table-light">
                    <tr>
                      <th>ขั้นตอน / เครื่องจักร</th>
                      <th className="text-end" style={{ width: 110 }}>เวลาต่อชิ้น</th>
                      <th className="text-end" style={{ width: 110 }} title="เวลาหยิบจับต่อชิ้น — ระบบบวกเข้ากับเวลาต่อชิ้นตอนคำนวณแผน">เวลาหยิบจับ</th>
                      <th className="text-end" style={{ width: 110 }}>เวลาตั้งเครื่อง</th>
                      <th style={{ width: 140 }}>รหัสจิ๊ก</th>
                      <th className="text-end" style={{ width: 170 }}>จัดการ</th>
                    </tr>
                  </thead>
                    {flow.steps.length === 0 && (
                      <tbody>
                      <tr>
                        <td colSpan={6} className="text-muted small text-center py-3">
                          สายการผลิตนี้ยังไม่มีขั้นตอน
                        </td>
                      </tr>
                      </tbody>
                    )}

                    {flow.steps.map((step, stepPos) => (
                      // หนึ่ง step = หนึ่ง tbody — ลากแล้วแถวเครื่องไปด้วยทั้งชุด
                      <Sortable
                        as="tbody"
                        key={step.id}
                        id={step.id}
                        enabled={canEdit && flow.steps.length > 1}
                        label={`ลากเพื่อย้ายขั้นตอน ${step.stepName}`}
                      >
                        {(stepHandle) => (<>
                        {/* ---- แถว Step ---- */}
                        <tr className="table-light">
                          <td>
                            {stepHandle}
                            <span className="text-muted me-2">{stepLabel(stepPos + 1)}</span>
                            <span className="fw-bold">{step.stepName || '(ไม่มีชื่อ)'}</span>
                            {step.setupGroup ? (
                              <span className="chip chip-info ms-2">setup: {step.setupGroup}</span>
                            ) : null}
                          </td>
                          <td colSpan={4} />
                          <td className="text-end text-nowrap">
                            {canEdit && (
                              <>
                                <IconButton
                                  icon="bi-arrow-up"
                                  label={`เลื่อนขั้นตอน ${step.stepName} ขึ้น`}
                                  variant="text-secondary"
                                  disabled={stepPos === 0}
                                  onClick={() => onMoveStep(step, stepPos - 1)}
                                />
                                <IconButton
                                  icon="bi-arrow-down"
                                  label={`เลื่อนขั้นตอน ${step.stepName} ลง`}
                                  variant="text-secondary"
                                  disabled={stepPos === flow.steps.length - 1}
                                  onClick={() => onMoveStep(step, stepPos + 1)}
                                />
                                <IconButton
                                  icon="bi-pencil-square"
                                  label={`แก้ไขขั้นตอน ${step.stepName}`}
                                  variant="text-primary"
                                  disabled={pending}
                                  onClick={() => onEditStep(step)}
                                />
                                <IconButton
                                  icon="bi-trash"
                                  label={`ลบขั้นตอน ${step.stepName}`}
                                  variant="text-danger"
                                  disabled={pending}
                                  onClick={() => onDeleteStep(step)}
                                />
                              </>
                            )}
                          </td>
                        </tr>

                        {/* ---- แถวเครื่องของ Step นั้น ---- */}
                        {step.machines.map((mc, altPos) => (
                          <tr
                            key={mc.id ?? `${step.stepIndex}-${mc.altIndex}`}
                            className={mc.isActive ? undefined : 'opacity-50'}
                          >
                            <td className="ps-4">
                              <i className="bi bi-arrow-return-right text-muted me-2" aria-hidden="true" />
                              <span className="text-muted me-2">{machineRoleLabel(altPos + 1)}</span>
                              <span className="fw-semibold">{mc.machine}</span>
                              {!mc.isActive && <span className="chip chip-ng ms-2">ปิดใช้งาน</span>}
                            </td>
                            <td className="num text-end">{mc.cycleTime}</td>
                            <td className="num text-end">{mc.handlingTime}</td>
                            <td className="num text-end">{mc.setupTime}</td>
                            <td className="num">{mc.jigId}</td>
                            <td className="text-end text-nowrap">
                              {canEdit && (
                                <>
                                  {/* เปิด/ปิด "เครื่องนี้ทำโมเดลนี้ไม่ได้ถาวร" — ทางแก้ที่ถูกต้องแทนการลบแถว
                                      (ลบแล้วเสีย cycle/setup/jig ที่ตั้งไว้ และลบตัวสุดท้ายไม่ได้)
                                      เครื่องเสียชั่วคราวใช้ปฏิทิน available_time = 0 เหมือนเดิม */}
                                  <IconButton
                                    icon={mc.isActive ? 'bi-toggle-on' : 'bi-toggle-off'}
                                    label={
                                      isLastActiveOfStep(step, mc)
                                        ? 'ปิดไม่ได้ — เป็นเครื่องสุดท้ายที่ยังใช้งานได้ของขั้นตอนนี้'
                                        : mc.isActive
                                          ? `ปิดใช้งาน ${mc.machine} (ทำโมเดลนี้ไม่ได้)`
                                          : `เปิดใช้งาน ${mc.machine}`
                                    }
                                    variant={mc.isActive ? 'text-success' : 'text-secondary'}
                                    disabled={pending || isLastActiveOfStep(step, mc)}
                                    onClick={() => onToggleActive(mc)}
                                  />
                                  <IconButton
                                    icon="bi-pencil-square"
                                    label={`แก้ไข ${mc.machine}`}
                                    variant="text-primary"
                                    disabled={pending}
                                    onClick={() => onEditMachine(mc)}
                                  />
                                  {/* เครื่องตัวสุดท้ายของ step ลบไม่ได้ — ตรงกับ guard ฝั่ง backend
                                      disable ตั้งแต่แรกดีกว่าปล่อยให้ไปเจอ 400 ภาษาอังกฤษ */}
                                  <IconButton
                                    icon="bi-trash"
                                    label={
                                      isLastMachineOfStep(step)
                                        ? 'ลบไม่ได้ — แต่ละขั้นตอนต้องมีเครื่องอย่างน้อย 1 ตัว'
                                        : `ลบ ${mc.machine}`
                                    }
                                    variant="text-danger"
                                    disabled={pending || isLastMachineOfStep(step)}
                                    onClick={() => onDeleteMachine(mc)}
                                  />
                                </>
                              )}
                            </td>
                          </tr>
                        ))}

                        {canEdit && (
                          <tr>
                            <td colSpan={6} className="ps-4 py-1 border-bottom">
                              <Button
                                size="sm"
                                variant="link"
                                className="p-0 text-success"
                                disabled={pending}
                                onClick={() => onAddAlt(step)}
                              >
                                <i className="bi bi-plus-lg me-1" aria-hidden="true" />
                                เพิ่มเครื่องสำรองให้{stepLabel(stepPos + 1)}
                              </Button>
                            </td>
                          </tr>
                        )}
                        </>)}
                      </Sortable>
                    ))}
                </Table>
                </SortList>
              </Card.Body>
            )}
            </>)}
          </Sortable>
        );
      })}
      </SortList>

      {/* เครื่องที่หลุดจาก step — ไม่ซ่อน เพราะยังอยู่ใน DB และ engine ยังอ่านอยู่ */}
      {orphanMachines.length > 0 && (
        <Card className="mb-3 border-warning">
          <Card.Header className="bg-warning-subtle fw-bold">
            <i className="bi bi-exclamation-triangle-fill me-2" aria-hidden="true" />
            เครื่องที่ยังไม่ผูกกับขั้นตอนไหน ({orphanMachines.length})
          </Card.Header>
          <Card.Body className="p-0">
            <p className="small text-muted px-3 pt-2 mb-2">
              เครื่องของ {model} ที่เลขกำกับไม่ตรงกับขั้นตอนไหนเลย — ระบบยังนำไปคำนวณแผนอยู่{' '}
              <strong>วิธีซ่อมคือกดแก้ไขแล้วเปลี่ยนเลขกำกับให้ตรงกับขั้นตอนที่มีอยู่จริง</strong>{' '}
              (ปุ่มลบใช้ไม่ได้กับแถวที่อยู่โดด ๆ เพราะระบบกันไม่ให้ลบเครื่องตัวสุดท้ายของแต่ละเลขกำกับ){' '}
              เลขดิบด้านล่างคือค่าที่ต้องแก้ให้ตรงกัน
            </p>
            <Table size="sm" hover className="mb-0 align-middle">
              <thead className="table-light">
                <tr>
                  <th>flow</th>
                  <th>step</th>
                  <th>alt</th>
                  <th>เครื่องจักร</th>
                  <th className="text-end">เวลาต่อชิ้น</th>
                  <th className="text-end" title="เวลาหยิบจับต่อชิ้น">เวลาหยิบจับ</th>
                  <th className="text-end">เวลาตั้งเครื่อง</th>
                  <th>รหัสจิ๊ก</th>
                  <th className="text-end">จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {orphanMachines.map((mc) => (
                  <tr key={mc.id}>
                    <td className="num">{mc.flowIndex}</td>
                    <td className="num">{mc.stepIndex}</td>
                    <td className="num">{mc.altIndex}</td>
                    <td className="fw-semibold">{mc.machine}</td>
                    <td className="num text-end">{mc.cycleTime}</td>
                    <td className="num text-end">{mc.handlingTime}</td>
                    <td className="num text-end">{mc.setupTime}</td>
                    <td className="num">{mc.jigId}</td>
                    <td className="text-end text-nowrap">
                      {canEdit && (
                        <>
                          <IconButton
                            icon="bi-pencil-square"
                            label={`แก้ไข ${mc.machine}`}
                            variant="text-primary"
                            disabled={pending}
                            onClick={() => onEditMachine(mc)}
                          />
                          {/* แถวที่อยู่โดด ๆ ลบไม่ได้ — backend นับเครื่องต่อ (flow, step) แล้วกัน
                              ตัวสุดท้ายไว้ ซึ่ง orphan เดี่ยวเข้าเงื่อนไขนั้นเสมอ */}
                          <IconButton
                            icon="bi-trash"
                            label={
                              canDeleteOrphan(mc)
                                ? `ลบ ${mc.machine}`
                                : 'ลบไม่ได้ — เป็นเครื่องตัวเดียวของเลขกำกับนี้ ให้แก้เลขกำกับแทน'
                            }
                            variant="text-danger"
                            disabled={pending || !canDeleteOrphan(mc)}
                            onClick={() => onDeleteMachine(mc)}
                          />
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card.Body>
        </Card>
      )}

      {flows.length === 0 && orphanMachines.length === 0 && (
        <div className="empty-state">
          <i className="bi bi-diagram-3" aria-hidden="true" />
          <div className="fw-bold">Model นี้ยังไม่มีขั้นตอนการผลิต</div>
        </div>
      )}
    </>
  );
};

RoutingTreeView.propTypes = {
  tree: PropTypes.shape({
    flows: PropTypes.array.isRequired,
    orphanMachines: PropTypes.array.isRequired,
  }).isRequired,
  model: PropTypes.string,
  canEdit: PropTypes.bool,
  wipRefs: PropTypes.number,
  pending: PropTypes.bool,
  onMoveStep: PropTypes.func.isRequired,
  onMoveFlow: PropTypes.func.isRequired,
  onAddStep: PropTypes.func.isRequired,
  onDeleteFlow: PropTypes.func.isRequired,
  onEditStep: PropTypes.func.isRequired,
  onDeleteStep: PropTypes.func.isRequired,
  onAddAlt: PropTypes.func.isRequired,
  onEditMachine: PropTypes.func.isRequired,
  onDeleteMachine: PropTypes.func.isRequired,
  onToggleActive: PropTypes.func.isRequired,
};

export default RoutingTreeView;

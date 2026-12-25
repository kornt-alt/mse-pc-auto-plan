// useListTable — ตารางรายการที่โหลดข้อมูลมาทั้งก้อน: ช่องค้นหาเดียว + เรียง/กรองที่หัวคอลัมน์ + แบ่งหน้า
// (User / AlertSettings / IssueDateMaster / JigMaster — endpoint คืนทุกแถว ไม่มี paging ฝั่ง server)
//
//   const list = useListTable(rows, COLS, { search: (r) => [r.a, r.b] });   // COLS + search ประกาศนอก component
//   <SearchBox list={list} placeholder="…" />  <FilterBar dt={list.dt} />
//   list.dt.th('a', 'หัว') · list.rows.map(...) · <TablePagination id unit {...list.pager} />
//
// ลำดับเดิมจาก backend คงไว้จนกว่าผู้ใช้จะกดเรียงเอง (/users เรียง PENDING ขึ้นก่อน)
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Button, Form, InputGroup } from 'react-bootstrap';
import { useDataTable } from '../table/useDataTable';

export const ALL_ROWS = 0; // pageSize = 0 → ไม่แบ่งหน้า

// คำค้นหลายคำคั่นด้วยเว้นวรรค = ต้องเจอทุกคำ (ช่องไหนก็ได้) ไม่สนตัวพิมพ์
export const searchRows = (rows, q, search) => {
  const words = String(q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((r) => {
    const hay = search(r).map((v) => String(v ?? '')).join('\n').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
};

export const usePager = (rows, resetKey, initialPageSize = 50) => {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);
  // เปลี่ยนการค้นหา/กรอง/เรียง = กลับหน้า 1 ไม่งั้นค้างอยู่หน้าที่ไม่มีข้อมูลแล้ว
  useEffect(() => setPage(1), [resetKey]);
  const setPageSize = useCallback((n) => { setPageSizeState(n); setPage(1); }, []);

  const n = rows.length;
  const all = pageSize === ALL_ROWS;
  const pageCount = all ? 1 : Math.max(1, Math.ceil(n / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = all ? 0 : (safePage - 1) * pageSize;
  return {
    rows: all ? rows : rows.slice(start, start + pageSize),
    pager: {
      page: safePage,
      pageCount,
      pageSize,
      onPageChange: setPage,
      onPageSizeChange: setPageSize,
      from: n === 0 ? 0 : start + 1,
      to: all ? n : Math.min(start + pageSize, n),
      filteredCount: n,
    },
  };
};

const useListTable = (allRows, columns, { search, pageSize } = {}) => {
  const [q, setQ] = useState('');
  const base = useMemo(() => (Array.isArray(allRows) ? allRows : []), [allRows]);
  const found = useMemo(() => (search ? searchRows(base, q, search) : base), [base, q, search]);
  const dt = useDataTable(found, columns);
  const { rows, pager } = usePager(dt.rows, `${q}|${dt.resetKey}`, pageSize);
  const clearDt = dt.clear;
  const clearAll = useCallback(() => { setQ(''); clearDt(); }, [clearDt]);
  return {
    q,
    setQ,
    dt,
    rows,
    total: base.length,
    filteredCount: dt.rows.length,
    filtering: q.trim() !== '' || dt.active > 0,
    clearAll,
    pager: { ...pager, total: base.length },
  };
};

export const SearchBox = ({ value, onChange, placeholder = 'ค้นหา', maxWidth = 320, id }) => (
  <InputGroup size="sm" style={{ maxWidth }}>
    <InputGroup.Text><i className="bi bi-search" aria-hidden="true" /></InputGroup.Text>
    <Form.Control
      id={id}
      value={value}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
    {value !== '' && (
      <Button variant="outline-secondary" title="ล้างคำค้นหา" aria-label="ล้างคำค้นหา" onClick={() => onChange('')}>
        <i className="bi bi-x-lg" aria-hidden="true" />
      </Button>
    )}
  </InputGroup>
);

// แถว "ไม่พบ" ในตาราง — ปุ่มล้างอยู่ตรงนั้นเลย ไม่ต้องเลื่อนกลับขึ้นไปหา (หัวตารางยังอยู่ให้แก้ตัวกรอง)
export const NoMatchRow = ({ colSpan, onClear, text = 'ไม่มีแถวที่ตรงกับการค้นหา/ตัวกรอง' }) => (
  <tr>
    <td colSpan={colSpan} className="text-center text-muted py-4">
      {text}
      {onClear && <Button size="sm" variant="link" onClick={onClear}>ล้างการค้นหา/ตัวกรอง</Button>}
    </td>
  </tr>
);

export default useListTable;

// components/layout/menu.js — รายการเมนูทั้งระบบ + role ที่เห็น (ใช้ร่วม SiteHeader และหน้าแรก Home.js)
// ⚠️ roles ต้องตรงกับ <ProtectedRoute roles> ใน App.js · ทดสอบใน App.test.js
//
// ADMIN/PLANNER: ทุกเมนู / MFG: ไม่มี Orders, Import (Calendar เข้าได้แต่ดูอย่างเดียว) /
// MC: Orders + กลุ่มแผนการผลิต / OPERATOR: Shop Floor เท่านั้น
// รายการเดี่ยว = { path, ... } / กลุ่ม dropdown = { label, items: [...] }
// desc = คำอธิบายสั้นใต้ชื่อเมนู และบนการ์ดหน้าแรก
export const MENU = [
  {
    path: '/shop-floor',
    label: 'Shop Floor',
    icon: 'bi-hdd-stack',
    desc: 'สแกน Batch บันทึกยอดผลิต และดูคิวงานของเครื่อง',
    roles: ['ADMIN', 'PLANNER', 'MFG', 'OPERATOR'],
  },
  // MC (Material Control) เข้า Orders ได้เพื่อแก้วัน material / Mat'l / Issue — ปุ่มวางแผนถูกซ่อนในหน้าเพจ (canPlan)
  {
    path: '/orders',
    label: 'Orders',
    icon: 'bi-list-check',
    desc: 'จัดลำดับออเดอร์ วันวัตถุดิบ วันยืนยันส่ง แล้วสั่ง Replan',
    roles: ['ADMIN', 'PLANNER', 'MC'],
  },
  {
    label: 'แผนการผลิต',
    icon: 'bi-calendar3-week',
    items: [
      { path: '/planning', label: 'Planning View', icon: 'bi-grid-3x3', desc: 'วันเสร็จ งานเสี่ยงช้า โหลดเครื่อง ใบสั่งงาน', roles: ['ADMIN', 'PLANNER', 'MFG', 'MC'] },
      { path: '/plan-actual', label: 'Plan & Actual', icon: 'bi-bar-chart-line', desc: 'แผนเทียบยอดผลิตจริงรายเครื่อง / รายใบ', roles: ['ADMIN', 'PLANNER', 'MFG', 'MC'] },
      { path: '/wip', label: 'WIP', icon: 'bi-box-seam', desc: 'งานค้างอยู่ขั้นตอนไหน กี่ชิ้น', roles: ['ADMIN', 'PLANNER', 'MFG', 'MC'] },
      { path: '/daily-result', label: 'Daily Result', icon: 'bi-clipboard-data', desc: 'ยอดผลิต OK / NG รายวันของเดือน', roles: ['ADMIN', 'PLANNER', 'MFG', 'MC'] },
    ],
  },
  {
    label: 'ตั้งค่า',
    icon: 'bi-gear',
    items: [
      // MFG ดูปฏิทินได้ (GET /calendar เปิดให้อยู่แล้ว) แต่แก้ไม่ได้ — หน้าเพจซ่อนปุ่มแก้เอง
      { path: '/calendar', label: 'Calendar', icon: 'bi-calendar-range', desc: 'เวลาทำงานของเครื่องรายวันและวันหยุด', roles: ['ADMIN', 'PLANNER', 'MFG'] },
      { path: '/routing-config', label: 'Routing Config', icon: 'bi-signpost-split', desc: 'ขั้นตอน เครื่อง เวลา และจิ๊กของแต่ละรุ่น', roles: ['ADMIN', 'PLANNER', 'MFG'] },
      { path: '/machine-master', label: 'Machine Master', icon: 'bi-cpu', desc: 'หน่วยเวลา กลุ่ม และปฏิทินของเครื่อง', roles: ['ADMIN', 'PLANNER', 'MFG'] },
      { path: '/ct-review', label: 'ตรวจ CT ข้ามรุ่น', icon: 'bi-stopwatch', desc: 'ไล่แก้เวลาทุกรุ่นในตารางเดียว', roles: ['ADMIN', 'PLANNER', 'MFG'] },
      { path: '/jig', label: 'Jig Master', icon: 'bi-tools', desc: 'ทะเบียนจิ๊ก แจ้งพัง / ส่งซ่อม', roles: ['ADMIN', 'PLANNER', 'MFG'] },
      { path: '/issue-date-master', label: 'JOB&MR DATE Master', icon: 'bi-file-earmark-text', desc: 'จำนวนวันที่ปล่อยเอกสารล่วงหน้า', roles: ['ADMIN', 'PLANNER'] },
      // Import Data เหลือ ADMIN/PLANNER — upload ถูก guard role เดียวกันแล้ว (Phase 3)
      { path: '/settings', label: 'Import Data', icon: 'bi-database-up', desc: 'ดึงออเดอร์จาก SAP และอัปโหลดไฟล์', roles: ['ADMIN', 'PLANNER'] },
      { divider: true },
      { path: '/alert-settings', label: 'ตั้งค่าแจ้งเตือน', icon: 'bi-envelope', desc: 'ผู้รับอีเมลแจ้งเตือน', roles: ['ADMIN', 'PLANNER'] },
      { path: '/user', label: 'ผู้ใช้งาน', icon: 'bi-people', desc: 'อนุมัติบัญชีและกำหนดสิทธิ์', roles: ['ADMIN'] },
    ],
  },
];

// ตรงหน้าปัจจุบันไหม — เทียบตรงตัวหรือเป็น path ย่อย เพื่อไม่ให้ /settings ไปคลุม /alert-settings
export const isActivePath = (pathname, path) => pathname === path || pathname.startsWith(`${path}/`);

// กรอง role ที่ระดับรายการก่อน แล้วค่อยตัดกลุ่มที่ไม่เหลือรายการทิ้ง
export const visibleMenu = (role) =>
  MENU.map((entry) => {
    if (!entry.items) return entry.roles.includes(role) ? entry : null;
    const items = entry.items.filter((it) => it.divider || it.roles.includes(role));
    // ตัด divider ที่ค้างหัว/ท้าย หรือติดกันหลังกรอง role ออก
    const cleaned = items.filter(
      (it, i) => !it.divider || (i > 0 && i < items.length - 1 && !items[i - 1].divider),
    );
    return cleaned.some((it) => !it.divider) ? { ...entry, items: cleaned } : null;
  }).filter(Boolean);

// หน้างานหลักของแต่ละ role — login เสร็จไปหน้านี้เลย ไม่ต้องแวะหน้าแรกแล้วกดอีกที
export const landingPath = (role) => {
  if (role === 'OPERATOR') return '/shop-floor';
  if (role === 'MFG') return '/planning';
  return '/orders';
};

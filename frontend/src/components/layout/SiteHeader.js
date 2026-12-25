// components/layout/SiteHeader.js — header 2 ชั้น (ธีมมาตรฐาน korn-ui-theme)
// ชั้นบน: ธีม / ผู้ใช้ / ออกจากระบบ · ชั้นหลัก: โลโก้ + เมนูตาม role (menu.js)
// ซ่อนที่ /login, /register และตอนยังไม่ login · สไตล์อยู่ใน theme/korn.css (คลาส mc-*)
// เลื่อนลง → mc-header--compact (แถบบนพับ, โลโก้เล็กลง) · เลื่อนกลับบนสุด → คลายออก
import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Navbar, Nav, NavDropdown, Container } from 'react-bootstrap';
import { isAuthenticated, getCurrentUser, apiCall } from '../../api/client';
import BrandLogo from './BrandLogo';
import ThemeToggle from './ThemeToggle';
import { isActivePath, visibleMenu } from './menu';

// ⚠️ เกณฑ์ย่อ/คลายต่างกัน (hysteresis) — แถบบนพับแล้วหน้าเตี้ยลง ถ้าใช้เกณฑ์เดียวจะสลับไปมาจนกระพริบ
const COMPACT_AT = 80;
const EXPAND_AT = 10;

const useCompactOnScroll = () => {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        setCompact((c) => (c ? y > EXPAND_AT : y > COMPACT_AT));
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);
  return compact;
};

// จำนวนคำขอรออนุมัติ (ADMIN) — ดึงใหม่ตอนเปลี่ยนหน้าให้ตัวเลขสดหลังกดอนุมัติ; ล้มก็เงียบ (เป็นแค่ตัวช่วยเตือน)
const usePendingCount = (enabled, pathname) => {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setCount(0);
      return undefined;
    }
    let alive = true;
    apiCall('/users/pending-count')
      .then((d) => { if (alive) setCount(d.count ?? 0); })
      .catch(() => {});
    return () => { alive = false; };
  }, [enabled, pathname]);
  return count;
};

const SiteHeader = () => {
  const { pathname } = useLocation();
  const compact = useCompactOnScroll();
  const [open, setOpen] = useState(false); // เมนู ☰ บนจอเล็ก

  // hooks ต้องเรียกก่อน early return เสมอ → คำนวณ hidden/user ไว้ก่อน
  const hidden = ['/login', '/register'].includes(pathname) || !isAuthenticated();
  const user = hidden ? null : getCurrentUser();
  const pendingCount = usePendingCount(user?.role === 'ADMIN', pathname);

  // เลือกเมนูแล้วพับ ☰ ให้เอง ไม่งั้นเมนูบังทั้งหน้าใหม่บนมือถือ
  useEffect(() => { setOpen(false); }, [pathname]);

  if (hidden) return null;

  const pendingBadge = pendingCount > 0 ? (
    <span className="badge rounded-pill bg-danger ms-1" title={`รออนุมัติ ${pendingCount} คน`}>
      {pendingCount}
    </span>
  ) : null;

  return (
    <header className={`mc-header${compact ? ' mc-header--compact' : ''}`}>
      <div className="mc-topbar">
        <Container fluid>
          <ThemeToggle />
          <span className="mc-topbar__user">
            <i className="bi bi-person-circle me-1" aria-hidden="true" />
            {user.full_name || user.username}
            <span className="mc-topbar__role">{user.role}</span>
          </span>
          <Link to="/logout">
            <i className="bi bi-box-arrow-right" aria-hidden="true" /> ออกจากระบบ
          </Link>
        </Container>
      </div>

      <div className="mc-mainbar">
        <Navbar expand="lg" expanded={open} onToggle={setOpen}>
          <Container fluid>
            <Navbar.Brand as={Link} to="/" className="mc-brand" title="หน้าแรก">
              <BrandLogo />
              <span className="mc-brand__text">
                <span className="mc-brand__title">MSE AUTO PLAN</span>
                <span className="mc-brand__sub">ระบบวางแผนการผลิต · MSE</span>
              </span>
            </Navbar.Brand>
            <Navbar.Toggle aria-controls="main-navbar" aria-label="เปิด/ปิดเมนู" />
            <Navbar.Collapse id="main-navbar">
              <Nav className="ms-auto mc-nav">
                {visibleMenu(user.role).map((entry) =>
                  entry.items ? (
                    <NavDropdown
                      key={entry.label}
                      id={`nav-${entry.label}`}
                      align="end"
                      className={entry.items.some((it) => it.path && isActivePath(pathname, it.path)) ? 'mc-active' : ''}
                      title={
                        <>
                          <i className={`bi ${entry.icon} me-1`} aria-hidden="true" />
                          {entry.label}
                          {/* /user ซ่อนใน dropdown → โชว์ badge ที่หัวกลุ่มด้วย ไม่งั้นเห็นเฉพาะตอนเปิดเมนู */}
                          {entry.items.some((it) => it.path === '/user') && pendingBadge}
                        </>
                      }
                    >
                      {entry.items.map((it, i) =>
                        it.divider ? (
                          <NavDropdown.Divider key={`div-${i}`} />
                        ) : (
                          <NavDropdown.Item key={it.path} as={Link} to={it.path} active={isActivePath(pathname, it.path)}>
                            <span className="mc-dd-title">{it.label}</span>
                            {it.path === '/user' && pendingBadge}
                            <small>{it.desc}</small>
                          </NavDropdown.Item>
                        ),
                      )}
                    </NavDropdown>
                  ) : (
                    <Nav.Link
                      key={entry.path}
                      as={Link}
                      to={entry.path}
                      className={isActivePath(pathname, entry.path) ? 'mc-active' : ''}
                    >
                      <i className={`bi ${entry.icon} me-1`} aria-hidden="true" />
                      {entry.label}
                    </Nav.Link>
                  ),
                )}
              </Nav>
            </Navbar.Collapse>
          </Container>
        </Navbar>
      </div>
    </header>
  );
};

export default SiteHeader;

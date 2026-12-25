// components/Home.js — หน้าแรก (กดโลโก้): การ์ดทางลัดตาม role + ลำดับงาน · ไม่ยิง API
// login เสร็จไม่ผ่านหน้านี้ — ไปหน้างานหลักของ role เลย (landingPath ใน layout/menu.js)
import React from 'react';
import { Link } from 'react-router-dom';
import { Container, Row, Col } from 'react-bootstrap';
import { getCurrentUser } from '../api/client';
import useReveal from './layout/useReveal';
import { landingPath, visibleMenu } from './layout/menu';

const FLOW = ['ดึงออเดอร์จาก SAP', 'ตรวจออเดอร์ / วันวัตถุดิบ', 'Replan', 'ดูแผนและงานเสี่ยงช้า', 'บันทึกยอดหน้างาน'];

const Tiles = ({ title, items }) => {
  const ref = useReveal();
  return (
    <section className="mc-section">
      <div className="mc-section__head">
        <h2 className="mc-section__title">{title}</h2>
      </div>
      <Row xs={1} sm={2} lg={4} className="g-3 mc-reveal" ref={ref}>
        {items.map((it, i) => (
          <Col key={it.path} className="mc-reveal__item" style={{ '--i': i }}>
            <Link to={it.path} className="mc-tile">
              <span className="mc-tile__icon"><i className={`bi ${it.icon} fs-4`} aria-hidden="true" /></span>
              <span className="mc-tile__title">{it.label}</span>
              <span className="mc-tile__desc">{it.desc}</span>
              <span className="mc-tile__go">เข้าใช้งาน <i className="bi bi-arrow-right" aria-hidden="true" /></span>
            </Link>
          </Col>
        ))}
      </Row>
    </section>
  );
};

const Home = () => {
  const user = getCurrentUser();
  const flowRef = useReveal();
  const menu = visibleMenu(user?.role);
  const daily = [
    ...menu.filter((e) => !e.items),
    ...menu.filter((e) => e.label === 'แผนการผลิต').flatMap((e) => e.items),
  ];
  const settings = menu.filter((e) => e.label === 'ตั้งค่า').flatMap((e) => e.items.filter((it) => !it.divider));

  return (
    <>
      <section className="mc-hero">
        <Container>
          <div className="mc-hero__inner">
            <span className="mc-hero__eyebrow">Production Planning · MSE</span>
            <h1>MSE AUTO PLAN</h1>
            <p>สวัสดี {user?.full_name || user?.username} — วางแผนการผลิตตามกำลังเครื่องจริง ติดตามผลได้ในที่เดียว</p>
            <Link to={landingPath(user?.role)} className="btn btn-light btn-lg">เริ่มทำงาน</Link>
          </div>
        </Container>
      </section>
      <Container>
        {daily.length > 0 && <Tiles title="งานประจำวัน" items={daily} />}
        {settings.length > 0 && <Tiles title="ตั้งค่าและข้อมูลหลัก" items={settings} />}
        <section className="mc-section">
          <div className="mc-section__head"><h2 className="mc-section__title">ลำดับงาน</h2></div>
          <div className="mc-flow mc-reveal" ref={flowRef}>
            {FLOW.map((step, i) => (
              <React.Fragment key={step}>
                {i > 0 && <i className="bi bi-arrow-right mc-flow__arrow" aria-hidden="true" />}
                <span className="mc-flow__step"><span className="mc-flow__num">{i + 1}</span>{step}</span>
              </React.Fragment>
            ))}
          </div>
        </section>
      </Container>
    </>
  );
};

export default Home;

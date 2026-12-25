// components/layout/SiteFooter.js — footer แถบเดียว (แอปทำงาน ตารางยาว จึงไม่ใส่คอลัมน์ลิงก์ซ้ำกับเมนู)
import React from 'react';
import { Container } from 'react-bootstrap';
import BrandLogo from './BrandLogo';

const SiteFooter = () => (
  <footer className="mc-footer">
    <Container fluid className="mc-footer__bottom">
      <span className="d-inline-flex align-items-center gap-2">
        <BrandLogo size="sm" alt="MinebeaMitsumi" />
        © {new Date().getFullYear()} MSE Auto Plan
      </span>
      <span>พัฒนาโดย <b>กรณ์</b></span>
    </Container>
  </footer>
);

export default SiteFooter;

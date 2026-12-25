// components/layout/useReveal.js — โผล่เมื่อเลื่อนมาถึง (แบบ AOS ของเว็บต้นแบบ แต่ไม่ต้องลง library)
//
// const ref = useReveal(); <div ref={ref} className="mc-reveal"> … </div>
// ใส่คลาส is-visible ครั้งเดียวเมื่อเข้าจอ · หน้าตา animation อยู่ใน theme.css (.mc-reveal)
// ไม่มี IntersectionObserver (browser เก่า) = แสดงเลย
import { useEffect, useRef } from 'react';

const useReveal = () => {
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      el.classList.add('is-visible');
      return undefined;
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        el.classList.add('is-visible');
        io.disconnect();
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return ref;
};

export default useReveal;

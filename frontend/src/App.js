import React from 'react';
import { BrowserRouter as Router, Routes, Route, Link, Navigate } from 'react-router-dom';
import { Container } from 'react-bootstrap';

import ProtectedRoute from './auth/ProtectedRoute';
import ErrorBoundary from './components/shared/ErrorBoundary';
import { isAuthenticated, getCurrentUser } from './api/client';
import { useFollowSystemTheme } from './utils/theme';
import SiteHeader from './components/layout/SiteHeader';
import SiteFooter from './components/layout/SiteFooter';
import PageTransition from './components/layout/PageTransition';
import Home from './components/Home';
import { PlanDataProvider } from './context/PlanDataContext';

import Login from './components/manage_user/Login';
import Logout from './components/manage_user/Logout';
import Register from './components/manage_user/Register';
import User from './components/manage_user/User';
import OrderControlTower from './pages/orders/OrderControlTower';
import PlanningView from './pages/planning/PlanningView';
import CalendarPage from './pages/calendar/CalendarPage';
import ImportPage from './pages/import/ImportPage';
import ShopFloorPage from './pages/shopFloor/ShopFloorPage';
import DailyResultPage from './pages/dailyResult/DailyResultPage';
import WipPage from './pages/wip/WipPage';
import PlanActualPage from './pages/planActual/PlanActualPage';
import RoutingConfigPage from './pages/routingConfig/RoutingConfigPage';
import CtReviewPage from './pages/ctReview/CtReviewPage';
import JigMasterPage from './pages/jig/JigMasterPage';
import IssueDateMasterPage from './pages/issueDateMaster/IssueDateMasterPage';
import MachineMasterPage from './pages/machineMaster/MachineMasterPage';
import AlertSettingsPage from './pages/alertSettings/AlertSettingsPage';

const NotFound = () => (
  <Container className="text-center mt-5">
    <div className="empty-state">
      <i className="bi bi-signpost-2" aria-hidden="true" />
      <h1 className="page-header__title justify-content-center">404 — ไม่พบหน้านี้</h1>
      <Link to="/" className="btn btn-mse mt-3">
        กลับหน้าหลัก
      </Link>
    </div>
  </Container>
);

// หน้าแรก: OPERATOR ใช้หน้าเดียว → Shop Floor เลย · คนอื่นเห็นการ์ดทางลัดตาม role
const HomeRoute = () => {
  if (!isAuthenticated()) return <Navigate to="/login" replace />;
  if (getCurrentUser()?.role === 'OPERATOR') return <Navigate to="/shop-floor" replace />;
  return <Home />;
};

const App = () => {
  useFollowSystemTheme();
  return (
  <Router basename="/MSE-PC-AUTO-PLAN">
    <PlanDataProvider>
    <SiteHeader />
    <main className="mc-main pt-3">
    {/* ครอบเฉพาะ <Routes> ไม่ครอบ SiteHeader — หน้าพังแล้วเมนูยังอยู่ ผู้ใช้กดไปหน้าอื่นต่อได้
        ไม่งั้นจอขาวทั้งแอป (กระทบหนักสุดที่ Shop Floor) ดู components/shared/ErrorBoundary.js */}
    <ErrorBoundary>
    <PageTransition>
    <Routes>
      <Route path="/" element={<HomeRoute />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/logout" element={<Logout />} />

      <Route
        path="/shop-floor"
        element={
          <ProtectedRoute>
            <ShopFloorPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/orders"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MC']}>
            <OrderControlTower />
          </ProtectedRoute>
        }
      />
      <Route
        path="/planning"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG', 'MC']}>
            <PlanningView />
          </ProtectedRoute>
        }
      />
      <Route
        path="/plan-actual"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG', 'MC']}>
            <PlanActualPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wip"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG', 'MC']}>
            <WipPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/daily-result"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG', 'MC']}>
            <DailyResultPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/calendar"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG']}>
            <CalendarPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/routing-config"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG']}>
            <RoutingConfigPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ct-review"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG']}>
            <CtReviewPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/jig"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG']}>
            <JigMasterPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/machine-master"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER', 'MFG']}>
            <MachineMasterPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/issue-date-master"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER']}>
            <IssueDateMasterPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER']}>
            <ImportPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/alert-settings"
        element={
          <ProtectedRoute roles={['ADMIN', 'PLANNER']}>
            <AlertSettingsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/user"
        element={
          <ProtectedRoute roles={['ADMIN']}>
            <User />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<NotFound />} />
    </Routes>
    </PageTransition>
    </ErrorBoundary>
    </main>
    <SiteFooter />
    </PlanDataProvider>
  </Router>
  );
};

export default App;

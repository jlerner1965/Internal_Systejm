import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import SignInLink from './pages/SignInLink.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Stock from './pages/Stock.jsx';
import Minerals from './pages/Minerals.jsx';
import Warehouses from './pages/Warehouses.jsx';
import Customers from './pages/Customers.jsx';
import Samples from './pages/Samples.jsx';
import Orders from './pages/Orders.jsx';
import Invoices from './pages/Invoices.jsx';
import Expenses from './pages/Expenses.jsx';
import Plan from './pages/Plan.jsx';
import Sites from './pages/Sites.jsx';
import Production from './pages/Production.jsx';
import Shipments from './pages/Shipments.jsx';
import Equipment from './pages/Equipment.jsx';
import Users from './pages/Users.jsx';
import Brand from './pages/Brand.jsx';
import Documents from './pages/Documents.jsx';
import Assets from './pages/Assets.jsx';
import Website from './pages/Website.jsx';
import WebsiteFiles from './pages/WebsiteFiles.jsx';
import WebsiteHistory from './pages/WebsiteHistory.jsx';
import Ads from './pages/Ads.jsx';
import Help from './pages/Help.jsx';
import Notify from './pages/Notify.jsx';
import Setup from './pages/Setup.jsx';
import Quotes from './pages/Quotes.jsx';
import Inbox from './pages/Inbox.jsx';
import Tasks from './pages/Tasks.jsx';
import Team from './pages/Team.jsx';
import Profile from './pages/Profile.jsx';

function Protected() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="splash">Loading…</div>;
  // Sign-in sends them back to where they were, not to the dashboard.
  if (!user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  return <Layout />;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/signin" element={<SignInLink />} />
        <Route element={<Protected />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/assets" element={<Assets />} />
          <Route path="/assets/website" element={<WebsiteFiles />} />
          <Route path="/locker" element={<Navigate to="/assets" replace />} />
          <Route path="/help" element={<Help />} />
          <Route path="/inbox" element={<Inbox />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/team" element={<Team />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/stock" element={<Stock />} />
          <Route path="/minerals" element={<Minerals />} />
          <Route path="/warehouses" element={<Warehouses />} />
          <Route path="/customers" element={<Customers />} />
          <Route path="/samples" element={<Samples />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/invoices" element={<Invoices />} />
          {/* One Marketing page, a tab each; it opens on the website tab. */}
          <Route path="/marketing" element={<Navigate to="/marketing/website" replace />} />
          <Route path="/marketing/website" element={<Website />} />
          <Route path="/marketing/ads" element={<Ads />} />
          <Route path="/marketing/history" element={<WebsiteHistory />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/plan" element={<Plan />} />
          <Route path="/sites" element={<Sites />} />
          <Route path="/production" element={<Production />} />
          <Route path="/shipments" element={<Shipments />} />
          <Route path="/equipment" element={<Equipment />} />
          <Route path="/users" element={<Users />} />
          <Route path="/notify" element={<Notify />} />
          <Route path="/setup" element={<Setup />} />
          <Route path="/quotes" element={<Quotes />} />
          <Route path="/documents" element={<Documents />} />
          <Route path="/brand" element={<Brand />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}

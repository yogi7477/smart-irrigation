import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  ArrowRight,
  Droplets,
  Eye,
  EyeOff,
  LoaderCircle,
  Lock,
  LogIn,
  Moon,
  Sun,
  UserPlus,
} from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';

function TextField({ id, label, value, onChange, placeholder, autoComplete, hint }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input
        id={id}
        type="text"
        className="input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint ? <p id={`${id}-hint`} className="mt-1.5 text-xs leading-relaxed text-muted">{hint}</p> : null}
    </div>
  );
}

function PasswordField({ id, label, value, onChange, autoComplete, placeholder }) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          className="input pr-11"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition hover:bg-panel hover:text-ink"
          aria-label={visible ? 'Hide password' : 'Show password'}
          title={visible ? 'Hide password' : 'Show password'}
        >
          {visible ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

function ErrorNote({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-rose-700 dark:text-rose-300">
      {children}
    </p>
  );
}

export default function Login() {
  const { user, authLoading, signIn, registerFarmer, theme, setTheme } = useApp();
  const [tab, setTab] = useState('login');
  const [farmerName, setFarmerName] = useState('');
  const [farmerPassword, setFarmerPassword] = useState('');
  const [farmerConfirm, setFarmerConfirm] = useState('');
  const [farmerError, setFarmerError] = useState('');
  const [farmerBusy, setFarmerBusy] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const isDark = theme === 'dark';

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-brand-400 border-t-transparent" aria-label="Checking session" />
      </div>
    );
  }
  if (user) return <Navigate to={user.role === 'admin' ? '/' : '/farmer'} replace />;

  const switchTab = (next) => {
    setTab(next);
    setFarmerError('');
  };

  const handleFarmerSubmit = async (event) => {
    event.preventDefault();
    setFarmerError('');
    const name = farmerName.trim();
    if (!name) {
      setFarmerError('Enter your username.');
      return;
    }
    if (name.length < 3) {
      setFarmerError('Username must be at least 3 characters.');
      return;
    }
    if (!farmerPassword) {
      setFarmerError('Enter your password.');
      return;
    }
    if (tab === 'register') {
      if (farmerPassword.length < 8) {
        setFarmerError('Make a password with at least 8 characters.');
        return;
      }
      if (farmerPassword !== farmerConfirm) {
        setFarmerError('The two passwords do not match.');
        return;
      }
    }
    setFarmerBusy(true);
    try {
      if (tab === 'login') await signIn(name, farmerPassword, 'farmer');
      else await registerFarmer(name, farmerPassword);
    } catch (error) {
      setFarmerError(error.message || 'Could not continue. Please try again.');
    } finally {
      setFarmerBusy(false);
    }
  };

  const handleAdminSubmit = async (event) => {
    event.preventDefault();
    setAdminError('');
    const name = adminName.trim();
    if (!name || !adminPassword) {
      setAdminError('Enter the admin username and password.');
      return;
    }
    setAdminBusy(true);
    try {
      await signIn(name, adminPassword, 'admin');
    } catch (error) {
      setAdminError(error.message || 'Admin sign-in failed. Please try again.');
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <button
        type="button"
        onClick={() => setTheme(isDark ? 'light' : 'dark')}
        className="icon-btn absolute right-4 top-4 bg-panel/80 backdrop-blur sm:right-6 sm:top-6"
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {isDark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
      </button>

      <div className="w-full max-w-[470px]">
        <header className="mb-6 flex flex-col items-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-400 via-brand-500 to-aqua-500 text-slate-950 shadow-glow">
            <Droplets size={25} strokeWidth={2.3} aria-hidden="true" />
          </span>
          <p className="mt-4 font-display text-xl font-semibold tracking-tight text-ink">Smart Irrigation</p>
          <p className="mt-1 text-sm text-muted">Simple watering control for your farm</p>
        </header>

        <section className="card overflow-hidden" aria-labelledby="farmer-heading">
          <div className="border-b border-line px-5 pb-5 pt-5 sm:px-6">
            <p className="eyebrow">Farmer access</p>
            <h1 id="farmer-heading" className="mt-1 font-display text-xl font-semibold tracking-tight text-ink">
              {tab === 'login' ? 'Sign in to your farm' : 'Create your account'}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              {tab === 'login'
                ? 'See your soil, pump, and farm lands in simple words.'
                : 'Use your name or farm name as the username. You can add your lands after signing in.'}
            </p>
          </div>

          <div className="px-5 py-5 sm:px-6">
            <div className="mb-5 grid grid-cols-2 rounded-xl border border-line bg-panel-2 p-1" role="tablist" aria-label="Farmer account">
              {[
                { key: 'login', label: 'Sign in' },
                { key: 'register', label: 'Create account' },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.key}
                  onClick={() => switchTab(item.key)}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
                    tab === item.key ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleFarmerSubmit} className="space-y-4" noValidate>
              <TextField
                id="farmer-username"
                label="Username"
                value={farmerName}
                onChange={setFarmerName}
                placeholder="e.g. asha_farm"
                autoComplete="username"
              />
              <PasswordField
                id="farmer-password"
                label="Password"
                value={farmerPassword}
                onChange={setFarmerPassword}
                placeholder={tab === 'register' ? 'At least 8 characters' : 'Your password'}
                autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
              />
              {tab === 'register' ? (
                <PasswordField
                  id="farmer-confirm"
                  label="Confirm password"
                  value={farmerConfirm}
                  onChange={setFarmerConfirm}
                  placeholder="Type the password again"
                  autoComplete="new-password"
                />
              ) : null}
              <ErrorNote>{farmerError}</ErrorNote>
              <button type="submit" className="btn btn-primary w-full" disabled={farmerBusy}>
                {farmerBusy ? (
                  <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
                ) : tab === 'login' ? (
                  <LogIn size={16} aria-hidden="true" />
                ) : (
                  <UserPlus size={16} aria-hidden="true" />
                )}
                {farmerBusy ? 'Please wait…' : tab === 'login' ? 'Sign in' : 'Create account'}
                {!farmerBusy ? <ArrowRight size={15} aria-hidden="true" /> : null}
              </button>
            </form>
          </div>
        </section>

        <section className="mt-4 rounded-3xl border border-line bg-panel/90 p-5 shadow-soft backdrop-blur sm:p-6" aria-labelledby="admin-heading">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-panel-2 text-muted">
                <Lock size={17} aria-hidden="true" />
              </span>
              <div>
                <p className="eyebrow">Admin access</p>
                <h2 id="admin-heading" className="mt-0.5 font-display text-base font-semibold tracking-tight text-ink">
                  Farm administrator
                </h2>
              </div>
            </div>
            <span className="badge border-line bg-panel-2 text-muted">Restricted</span>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            For the farm admin only. This opens the full control center with sensors, schedules, and device settings. Admin accounts cannot be created from this page.
          </p>
          <form onSubmit={handleAdminSubmit} className="mt-4 space-y-3" noValidate>
            <TextField
              id="admin-username"
              label="Admin username"
              value={adminName}
              onChange={setAdminName}
              placeholder="Admin username"
              autoComplete="username"
            />
            <PasswordField
              id="admin-password"
              label="Admin password"
              value={adminPassword}
              onChange={setAdminPassword}
              placeholder="Admin password"
              autoComplete="current-password"
            />
            <ErrorNote>{adminError}</ErrorNote>
            <button type="submit" className="btn btn-secondary w-full" disabled={adminBusy}>
              {adminBusy ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />}
              {adminBusy ? 'Checking…' : 'Open admin panel'}
            </button>
          </form>
        </section>

        <p className="mt-4 text-center text-[11px] text-muted">
          Local app · Accounts and farm records stay on this computer.
        </p>
      </div>
    </div>
  );
}

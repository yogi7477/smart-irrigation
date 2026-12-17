import { useCallback, useEffect, useMemo, useState } from 'react';
import { LoaderCircle, Map, Plus, RefreshCw, Sprout, Layers } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import { Card, EmptyState, InlineAlert, Modal, PageIntro } from '../components/Ui.jsx';
import FarmLandCard from '../components/FarmLandCard.jsx';
import LandFormModal from '../components/LandFormModal.jsx';

function formatTotalAcres(value) {
  if (!Number.isFinite(value)) return '0';
  return `${value % 1 === 0 ? value.toFixed(0) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}`;
}

export default function FarmLands() {
  const { user, pushToast } = useApp();
  const adminMode = user?.role === 'admin';
  const [items, setItems] = useState([]);
  const [farmers, setFarmers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await api('/api/farm-lands');
      setItems(data.items || []);
      setFarmers(data.farmers || []);
      setError(null);
    } catch (err) {
      setError(err.message || 'Could not load land records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const totalAcres = items.reduce((sum, land) => sum + (Number(land.area_acres) || 0), 0);
    const crops = new Set(items.map((land) => String(land.crop || '').trim().toLowerCase()).filter(Boolean));
    return { totalAcres, crops: crops.size };
  }, [items]);

  const openAdd = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (land) => {
    setEditing(land);
    setFormOpen(true);
  };

  const handleSaved = async (land, wasEditing) => {
    setFormOpen(false);
    setEditing(null);
    pushToast({
      tone: 'success',
      title: wasEditing ? 'Land updated' : 'Land added',
      message: `${land.name} · ${land.crop} · ${formatTotalAcres(Number(land.area_acres))} acres`,
    });
    await load(true);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/api/farm-lands/${deleteTarget.id}`, { method: 'DELETE' });
      pushToast({ tone: 'info', title: 'Land removed', message: `${deleteTarget.name} was removed from the list.` });
      setDeleteTarget(null);
      await load(true);
    } catch (err) {
      setError(err.message || 'Could not remove this land.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const addDisabled = adminMode && farmers.length === 0;

  return (
    <div>
      <PageIntro
        eyebrow={adminMode ? 'Farm management' : 'My lands'}
        title={adminMode ? 'Farm Lands' : 'My Lands'}
        description={adminMode
          ? 'All land records from farmer accounts. View, add, edit, or remove a field and its crop, soil, and water details.'
          : 'Keep a simple record of each field or plot. Add what you grow, its size, and where the water comes from.'}
        actions={(
          <>
            <button type="button" onClick={() => load()} className="btn btn-secondary" disabled={loading}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            <button type="button" onClick={openAdd} className="btn btn-primary" disabled={addDisabled}>
              <Plus size={16} aria-hidden="true" />
              {adminMode ? 'Add a land' : 'Add a land'}
            </button>
          </>
        )}
      />

      {adminMode && farmers.length === 0 && !loading ? (
        <div className="mb-5">
          <InlineAlert tone="info" title="No farmer accounts yet">
            Ask farmers to create accounts on the login page. After that, their names appear here so you can add lands for them.
          </InlineAlert>
        </div>
      ) : null}

      {error ? (
        <div className="mb-5">
          <InlineAlert tone="danger" title="Could not load land records">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{error}</span>
              <button type="button" onClick={() => load()} className="btn btn-secondary btn-sm">Try again</button>
            </div>
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card flex items-center gap-3 p-4">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-300">
            <Map size={18} aria-hidden="true" />
          </span>
          <div>
            <p className="eyebrow">Lands recorded</p>
            <p className="mt-0.5 font-display text-xl font-semibold text-ink">{items.length}</p>
          </div>
        </div>
        <div className="card flex items-center gap-3 p-4">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-300">
            <Layers size={18} aria-hidden="true" />
          </span>
          <div>
            <p className="eyebrow">Total area</p>
            <p className="mt-0.5 font-display text-xl font-semibold text-ink">{formatTotalAcres(stats.totalAcres)} <span className="text-sm font-semibold text-muted">acres</span></p>
          </div>
        </div>
        <div className="card flex items-center gap-3 p-4">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-300">
            <Sprout size={18} aria-hidden="true" />
          </span>
          <div>
            <p className="eyebrow">Different crops</p>
            <p className="mt-0.5 font-display text-xl font-semibold text-ink">{stats.crops}</p>
          </div>
        </div>
      </div>

      <div className="mt-5">
        {loading && items.length === 0 ? (
          <Card>
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <LoaderCircle size={24} className="animate-spin text-brand-500" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-ink">Loading land records…</p>
            </div>
          </Card>
        ) : items.length === 0 ? (
          <Card>
            <EmptyState
              icon={Sprout}
              title={adminMode ? 'No lands added yet' : 'No lands added yet'}
              message={adminMode
                ? 'Ask a farmer to create an account on the login page, then add their fields here.'
                : 'Add your fields to keep the crop, area, soil, and water details in one place.'}
              action={(
                <button type="button" onClick={openAdd} className="btn btn-primary btn-sm" disabled={addDisabled}>
                  <Plus size={14} aria-hidden="true" /> Add a land
                </button>
              )}
            />
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {items.map((land) => (
              <FarmLandCard
                key={land.id}
                land={land}
                adminMode={adminMode}
                onEdit={openEdit}
                onDelete={setDeleteTarget}
              />
            ))}
          </div>
        )}
      </div>

      <LandFormModal
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        onSaved={handleSaved}
        land={editing}
        farmers={farmers}
        adminMode={adminMode}
      />

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => (!deleting ? setDeleteTarget(null) : null)}
        title="Remove this land?"
        subtitle="This removes the land details from the list. It does not change anything on the device."
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Keep it
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmDelete} disabled={deleting}>
              {deleting ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : null}
              {deleting ? 'Removing…' : 'Remove land'}
            </button>
          </>
        )}
      >
        {deleteTarget ? (
          <p className="text-sm leading-relaxed text-muted">
            <span className="font-semibold text-ink">{deleteTarget.name}</span> · {deleteTarget.crop} · {formatTotalAcres(Number(deleteTarget.area_acres))} acres
          </p>
        ) : null}
      </Modal>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { api } from '../services/api.js';
import { Modal } from './Ui.jsx';

function todayIso() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const EMPTY_FORM = {
  name: '',
  crop: '',
  area_acres: '',
  location: '',
  soil_type: '',
  water_source: '',
  planting_date: '',
  notes: '',
  owner_username: '',
};

export default function LandFormModal({ open, onClose, onSaved, land, farmers = [], adminMode = false }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const editing = Boolean(land);
  const noFarmer = adminMode && !editing && farmers.length === 0;

  useEffect(() => {
    if (!open) return;
    setError('');
    setSaving(false);
    if (land) {
      setForm({
        name: land.name || '',
        crop: land.crop || '',
        area_acres: land.area_acres != null ? String(land.area_acres) : '',
        location: land.location || '',
        soil_type: land.soil_type || '',
        water_source: land.water_source || '',
        planting_date: land.planting_date || '',
        notes: land.notes || '',
        owner_username: land.owner_username || '',
      });
    } else {
      setForm(EMPTY_FORM);
    }
  }, [open, land]);

  const setField = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    const name = form.name.trim();
    const crop = form.crop.trim();
    const area = Number(form.area_acres);
    if (!name) {
      setError('Enter a name for this land.');
      return;
    }
    if (!crop) {
      setError('Enter the crop grown on this land.');
      return;
    }
    if (!form.area_acres || !Number.isFinite(area) || area <= 0) {
      setError('Enter the land area in acres. Use a number greater than 0.');
      return;
    }
    if (noFarmer) {
      setError('No farmer accounts exist yet. Ask a farmer to create an account first.');
      return;
    }
    if (adminMode && !editing && !form.owner_username) {
      setError('Choose the farmer who owns this land.');
      return;
    }
    const payload = {
      name,
      crop,
      area_acres: area,
      location: form.location.trim(),
      soil_type: form.soil_type.trim(),
      water_source: form.water_source.trim(),
      planting_date: form.planting_date || null,
      notes: form.notes.trim(),
    };
    if (adminMode && !editing) payload.owner_username = form.owner_username;

    setSaving(true);
    try {
      const result = editing
        ? await api(`/api/farm-lands/${land.id}`, { method: 'PUT', body: payload })
        : await api('/api/farm-lands', { method: 'POST', body: payload });
      onSaved(result.land, editing);
    } catch (err) {
      setError(err.message || 'Could not save this land. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => (!saving ? onClose() : null)}
      title={editing ? 'Edit land' : 'Add a land'}
      subtitle="Keep simple details about this field or plot. Only the name, crop, and area are needed."
      maxWidth="max-w-xl"
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="land-form" className="btn btn-primary" disabled={saving || noFarmer}>
            {saving ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : null}
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add land'}
          </button>
        </>
      )}
    >
      <form id="land-form" onSubmit={handleSubmit} className="space-y-4" noValidate>
        {noFarmer ? (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
            No farmer accounts exist yet. Ask a farmer to create an account on the login page first. Then come back here to add their land.
          </p>
        ) : null}

        {adminMode && !editing && farmers.length > 0 ? (
          <div>
            <label htmlFor="land-owner" className="label">Farmer</label>
            <select id="land-owner" className="input" value={form.owner_username} onChange={setField('owner_username')}>
              <option value="">Choose the farmer</option>
              {farmers.map((farmer) => (
                <option key={farmer.username} value={farmer.username}>{farmer.username}</option>
              ))}
            </select>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">This land will appear on that farmer&apos;s page.</p>
          </div>
        ) : null}

        {adminMode && editing ? (
          <p className="surface-inset px-3.5 py-2.5 text-xs text-muted">
            Owner: <span className="font-semibold text-ink">{land?.owner_username || 'Unknown'}</span>
          </p>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="land-name" className="label">Land name</label>
            <input id="land-name" type="text" className="input" value={form.name} onChange={setField('name')} placeholder="e.g. North field" maxLength={80} />
          </div>
          <div>
            <label htmlFor="land-crop" className="label">Crop grown</label>
            <input id="land-crop" type="text" className="input" value={form.crop} onChange={setField('crop')} placeholder="e.g. Tomato" maxLength={60} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="land-area" className="label">Area (acres)</label>
            <input
              id="land-area"
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              className="input"
              value={form.area_acres}
              onChange={setField('area_acres')}
              placeholder="e.g. 2.5"
            />
          </div>
          <div>
            <label htmlFor="land-planting" className="label">Planting date <span className="font-medium normal-case tracking-normal text-muted/80">(optional)</span></label>
            <input id="land-planting" type="date" className="input" max={todayIso()} value={form.planting_date} onChange={setField('planting_date')} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="land-location" className="label">Village or location <span className="font-medium normal-case tracking-normal text-muted/80">(optional)</span></label>
            <input id="land-location" type="text" className="input" value={form.location} onChange={setField('location')} placeholder="e.g. Near the canal" maxLength={120} />
          </div>
          <div>
            <label htmlFor="land-soil" className="label">Soil type <span className="font-medium normal-case tracking-normal text-muted/80">(optional)</span></label>
            <input id="land-soil" type="text" className="input" list="land-soil-options" value={form.soil_type} onChange={setField('soil_type')} placeholder="e.g. Loamy" maxLength={60} />
            <datalist id="land-soil-options">
              <option value="Loamy" />
              <option value="Clay" />
              <option value="Sandy" />
              <option value="Silt" />
              <option value="Black soil" />
              <option value="Red soil" />
              <option value="Alluvial" />
            </datalist>
          </div>
        </div>

        <div>
          <label htmlFor="land-water" className="label">Water source <span className="font-medium normal-case tracking-normal text-muted/80">(optional)</span></label>
          <input id="land-water" type="text" className="input" list="land-water-options" value={form.water_source} onChange={setField('water_source')} placeholder="e.g. Borewell, canal, pond" maxLength={60} />
          <datalist id="land-water-options">
            <option value="Borewell" />
            <option value="Open well" />
            <option value="Canal" />
            <option value="Pond" />
            <option value="Drip" />
            <option value="Rain fed" />
          </datalist>
        </div>

        <div>
          <label htmlFor="land-notes" className="label">Notes <span className="font-medium normal-case tracking-normal text-muted/80">(optional)</span></label>
          <textarea
            id="land-notes"
            rows={3}
            className="input resize-y"
            value={form.notes}
            onChange={setField('notes')}
            placeholder="Anything you want to remember about this land"
            maxLength={500}
          />
        </div>

        {error ? (
          <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-rose-700 dark:text-rose-300">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

import { useMemo, useState } from 'react';
import {
  MAX_COPIES, MAX_COPIES_BATTLELINE, POINTS_LIMITS, entryPoints, listPoints, newList, toArmyDef, validateList,
  type ArmyList,
} from '../data/armyList';
import { FACTIONS, getFaction, type BattlefieldRole, type Datasheet } from '../data/factions';
import { unitFromDef } from '../engine/game';
import { Datasheet as DatasheetCard } from './Panels';

const ROLES: BattlefieldRole[] = ['Character', 'Battleline', 'Infantry', 'Vehicle', 'Monster'];

interface Props {
  saved: ArmyList[];
  onSave: (list: ArmyList) => void;
  onDelete: (id: string) => void;
  onBack: () => void;
  initialId?: string;
}

/** Saved-army list on the left, editor on the right. */
export function ArmyBuilder({ saved, onSave, onDelete, onBack, initialId }: Props) {
  const [editing, setEditing] = useState<ArmyList | null>(() => saved.find((l) => l.id === initialId) ?? null);
  const [dirty, setDirty] = useState(false);

  const open = (l: ArmyList) => {
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    setEditing(structuredClone(l));
    setDirty(false);
  };
  const update = (l: ArmyList) => {
    setEditing(l);
    setDirty(true);
  };

  return (
    <div className="builder">
      <header className="topbar">
        <button className="ghost" onClick={() => { if (!dirty || window.confirm('Leave without saving?')) onBack(); }}>⟵ Back</button>
        <div className="round">Army Builder</div>
      </header>
      <div className="builder-main">
        <aside className="builder-lists">
          <button onClick={() => open(newList())}>+ New army</button>
          {saved.length === 0 && <p className="muted small">No saved armies yet.</p>}
          {saved.map((l) => {
            const f = getFaction(l.factionId)!;
            const errs = validateList(l);
            return (
              <div key={l.id} className={`saved-army ${editing?.id === l.id ? 'sel' : ''}`} onClick={() => open(l)}>
                <div className="sa-name" style={{ borderColor: f.color }}>{l.name}</div>
                <div className="muted small">{f.name} · {listPoints(l)}/{l.pointsLimit} pts {errs.length ? '· ⚠' : ''}</div>
              </div>
            );
          })}
        </aside>
        {editing ? (
          <Editor
            list={editing}
            dirty={dirty}
            onChange={update}
            onSave={() => { onSave(editing); setDirty(false); }}
            onDelete={() => {
              if (!window.confirm(`Delete "${editing.name}"?`)) return;
              onDelete(editing.id);
              setEditing(null);
              setDirty(false);
            }}
            onDuplicate={() => update({ ...structuredClone(editing), id: newList().id, name: `${editing.name} (copy)` })}
            isSaved={saved.some((l) => l.id === editing.id)}
          />
        ) : (
          <div className="builder-empty">
            <h2>Build an army</h2>
            <p className="muted">Choose <b>New army</b> to start, or pick a saved army to edit it.</p>
            <div className="faction-tiles">
              {FACTIONS.map((f) => (
                <button key={f.id} className="faction-tile" style={{ borderColor: f.color }} onClick={() => open(newList(f.id))}>
                  <b style={{ color: f.color }}>{f.name}</b>
                  <span className="muted small">{f.datasheets.length} units · {f.detachments.length} detachments</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Editor({ list, dirty, onChange, onSave, onDelete, onDuplicate, isSaved }: {
  list: ArmyList; dirty: boolean; onChange: (l: ArmyList) => void; onSave: () => void; onDelete: () => void;
  onDuplicate: () => void; isSaved: boolean;
}) {
  const faction = getFaction(list.factionId)!;
  const [preview, setPreview] = useState<string | null>(null);
  const points = listPoints(list);
  const errors = validateList(list);
  const detachment = faction.detachments.find((d) => d.id === list.detachmentId);

  const copies = (id: string) => list.units.filter((u) => u.datasheetId === id).length;
  const add = (ds: Datasheet, models: number) => onChange({ ...list, units: [...list.units, { datasheetId: ds.id, models }] });
  const setFaction = (id: string) => {
    if (id === list.factionId) return;
    if (list.units.length && !window.confirm('Changing faction removes all units. Continue?')) return;
    const f = getFaction(id)!;
    onChange({ ...list, factionId: id, detachmentId: f.detachments[0].id, units: [], name: list.name.startsWith('New ') ? `New ${f.name} army` : list.name });
  };

  const previewDs = faction.datasheets.find((d) => d.id === preview);
  const previewUnit = useMemo(() => {
    if (!previewDs) return null;
    const def = toArmyDef({ ...list, units: [{ datasheetId: previewDs.id, models: previewDs.sizes[previewDs.sizes.length - 1].models }] }).units[0];
    return unitFromDef(def, 0, 'preview');
  }, [previewDs, list]);

  return (
    <div className="editor">
      <section className="card editor-head">
        <input className="army-name" value={list.name} onChange={(e) => onChange({ ...list, name: e.target.value })} aria-label="Army name" />
        <div className="editor-row">
          <label>Faction
            <select value={list.factionId} onChange={(e) => setFaction(e.target.value)}>
              {FACTIONS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </label>
          <label>Points limit
            <select value={list.pointsLimit} onChange={(e) => onChange({ ...list, pointsLimit: Number(e.target.value) })}>
              {POINTS_LIMITS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <div className={`points ${points > list.pointsLimit ? 'over' : ''}`}>
            <b>{points}</b> / {list.pointsLimit} pts
            <div className="points-bar"><div style={{ width: `${Math.min(100, (points / list.pointsLimit) * 100)}%` }} /></div>
          </div>
        </div>
        <div className="rule"><b>Army rule — {faction.armyRule.name}:</b> {faction.armyRule.description}</div>
        <div className="detachments">
          {faction.detachments.map((d) => (
            <label key={d.id} className={`detachment ${d.id === list.detachmentId ? 'sel' : ''}`}>
              <input type="radio" name="detachment" checked={d.id === list.detachmentId} onChange={() => onChange({ ...list, detachmentId: d.id })} />
              <span><b>{d.name}</b><br /><span className="small">{d.description}</span></span>
            </label>
          ))}
        </div>
        {!detachment && <p className="warn">Choose a detachment.</p>}
      </section>

      <div className="editor-cols">
        <section className="card catalogue">
          <div className="card-title">Add units</div>
          {ROLES.map((role) => {
            const dss = faction.datasheets.filter((d) => d.role === role);
            if (!dss.length) return null;
            return (
              <div key={role} className="role-group">
                <div className="role-name">{role}</div>
                {dss.map((ds) => {
                  const max = ds.role === 'Battleline' ? MAX_COPIES_BATTLELINE : MAX_COPIES;
                  const n = copies(ds.id);
                  const t = ds.template;
                  return (
                    <div key={ds.id} className="ds-row">
                      <button className="ds-name ghost" onClick={() => setPreview(preview === ds.id ? null : ds.id)} title="Show datasheet">
                        <b>{ds.name}</b>
                        <span className="muted small">M{t.move}" T{t.toughness} Sv{t.save}+{t.invuln ? ` ${t.invuln}++` : ''} W{t.wounds}{t.feelNoPain ? ` FNP${t.feelNoPain}+` : ''}</span>
                      </button>
                      <div className="ds-add">
                        {ds.sizes.map((sz) => (
                          <button key={sz.models} disabled={n >= max} onClick={() => add(ds, sz.models)} title={n >= max ? `Max ${max}` : ''}>
                            +{sz.models > 1 ? ` ${sz.models}` : ''} <small>{sz.points}</small>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
          {previewUnit && (
            <div className="preview">
              <DatasheetCard unit={previewUnit} color={faction.color} />
            </div>
          )}
        </section>

        <section className="card roster-card">
          <div className="card-title">Your army ({list.units.length} units)</div>
          {list.units.length === 0 && <p className="muted small">Add units from the left.</p>}
          {list.units.map((e, i) => {
            const ds = faction.datasheets.find((d) => d.id === e.datasheetId);
            if (!ds) return null;
            return (
              <div key={i} className="entry">
                <span className="entry-name">{ds.name}</span>
                {ds.sizes.length > 1 ? (
                  <select value={e.models} onChange={(ev) => {
                    const units = list.units.slice();
                    units[i] = { ...e, models: Number(ev.target.value) };
                    onChange({ ...list, units });
                  }}>
                    {ds.sizes.map((sz) => <option key={sz.models} value={sz.models}>{sz.models} models</option>)}
                  </select>
                ) : <span className="muted small">{e.models} model{e.models > 1 ? 's' : ''}</span>}
                <span className="entry-pts">{entryPoints(list, e)}</span>
                <button className="ghost x" title="Remove" onClick={() => onChange({ ...list, units: list.units.filter((_, j) => j !== i) })}>✕</button>
              </div>
            );
          })}
          {errors.length > 0 && (
            <ul className="errors">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
          )}
          <div className="editor-actions">
            <button onClick={onSave} disabled={!dirty && isSaved}>{isSaved ? (dirty ? 'Save changes' : 'Saved') : 'Save army'}</button>
            <button className="ghost" onClick={onDuplicate}>Duplicate</button>
            {isSaved && <button className="ghost" onClick={onDelete}>Delete</button>}
          </div>
          {errors.length > 0 && <p className="muted small">You can save an unfinished army, but it can only be used in a battle once the problems above are fixed.</p>}
        </section>
      </div>
    </div>
  );
}

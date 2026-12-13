import { useDeferredValue, useMemo } from "react";
import { LAST_ACTUAL } from "../../../src/engine/masterdata";
import { DEMO_SCENARIOS, describeDriver, validateDriver, type Driver, type Scenario } from "../../../src/engine/scenarios";
import { DRIVER_KINDS, DriverEditor, newDriver } from "../components/DriverEditor";
import { ScenarioResultView } from "../components/ScenarioResultView";
import { evaluate } from "../model";
import { canEditScenarios, type Role } from "../store";
import type { ChartTheme } from "../theme";

export const BASE: Scenario = { id: "Base", name: "Base", description: "The forecast of record (FC-2026-11): the chosen forecast methods, with no overlays.", drivers: [] };
export const APPROVED_ID = "Approved";

export function Scenarios({ theme, role, saved, setSaved, approved, selected, select }: {
  theme: ChartTheme;
  role: Role;
  saved: Scenario[];
  setSaved: (s: Scenario[]) => void;
  /** Base plus the Finance Manager's approved AI adjustments, if any. */
  approved: Scenario | null;
  selected: string;
  select: (id: string) => void;
}) {
  const builtIn = [BASE, ...DEMO_SCENARIOS];
  const all = [...builtIn, ...(approved ? [approved] : []), ...saved];
  const scenario = all.find((s) => s.id === selected) ?? BASE;
  const own = saved.some((s) => s.id === scenario.id);
  const editable = own && canEditScenarios(role);

  const valid = scenario.drivers.filter((d) => validateDriver(d, LAST_ACTUAL).length === 0);
  const invalid = scenario.drivers.length - valid.length;
  const runnable = useDeferredValue(useMemo(() => ({ ...scenario, drivers: valid }), [JSON.stringify(scenario), JSON.stringify(valid)]));
  const result = useMemo(() => evaluate(runnable), [runnable]);

  const update = (next: Scenario) => setSaved(saved.map((s) => (s.id === next.id ? next : s)));
  const create = (from: Scenario) => {
    const id = `S${Date.now().toString(36)}`;
    const copy: Scenario = {
      id,
      name: from.drivers.length ? `${from.name} (copy)` : "New scenario",
      description: from.drivers.length ? from.description : "Describe what this scenario assumes.",
      drivers: from.drivers.map((d) => ({ ...d })),
    };
    setSaved([...saved, copy]);
    select(id);
  };
  const remove = () => {
    setSaved(saved.filter((s) => s.id !== scenario.id));
    select(BASE.id);
  };

  return (
    <div className="layout">
      <aside className="side" aria-label="Scenarios">
        <h2 className="side-title">Scenarios</h2>
        <ScenarioList title="FP&A set" items={builtIn} selected={scenario.id} select={select} />
        {approved && <ScenarioList title="Approved by the Finance Manager" items={[approved]} selected={scenario.id} select={select} />}
        <ScenarioList title="Saved in this browser" items={saved} selected={scenario.id} select={select} empty="None yet." />
        {canEditScenarios(role) ? (
          <button type="button" className="primary block" onClick={() => create(BASE)}>New scenario</button>
        ) : (
          <p className="muted small">Switch to FP&A analyst to build scenarios.</p>
        )}
      </aside>

      <div className="main">
        <section className="card scenario-head">
          {editable ? (
            <div className="edit-head">
              <label className="field wide">
                <span>Name</span>
                <input type="text" value={scenario.name} onChange={(e) => update({ ...scenario, name: e.target.value })} />
              </label>
              <label className="field wide">
                <span>Description</span>
                <input type="text" value={scenario.description} onChange={(e) => update({ ...scenario, description: e.target.value })} />
              </label>
            </div>
          ) : (
            <div>
              <h2>{scenario.name}</h2>
              <p className="muted">{scenario.description}</p>
            </div>
          )}
          <div className="head-actions">
            {canEditScenarios(role) && <button type="button" className="ghost" onClick={() => create(scenario)}>Duplicate</button>}
            {editable && <button type="button" className="ghost danger" onClick={remove}>Delete</button>}
          </div>
          {!editable && scenario.drivers.length > 0 && (
            <ol className="driver-list">
              {scenario.drivers.map((d, i) => (
                <li key={i}><strong>{describeDriver(d)}</strong>{d.reason ? <span className="muted"> · {d.reason}</span> : null}</li>
              ))}
            </ol>
          )}
        </section>

        {editable && (
          <section className="card">
            <header className="card-head">
              <div>
                <h3>Drivers</h3>
                <p className="muted">Applied in order to the Base. The engine recalculates as you type.</p>
              </div>
              <div className="card-actions">
                <select aria-label="Add a driver" value="" onChange={(e) => e.target.value && update({ ...scenario, drivers: [...scenario.drivers, newDriver(e.target.value as Driver["kind"])] })}>
                  <option value="">Add a driver…</option>
                  {DRIVER_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
                </select>
              </div>
            </header>
            {scenario.drivers.length === 0 && <p className="muted">No drivers yet: this scenario equals the Base.</p>}
            {scenario.drivers.map((d, i) => (
              <DriverEditor
                key={i}
                index={i}
                driver={d}
                onChange={(nd) => update({ ...scenario, drivers: scenario.drivers.map((x, j) => (j === i ? nd : x)) })}
                onRemove={() => update({ ...scenario, drivers: scenario.drivers.filter((_, j) => j !== i) })}
              />
            ))}
            {invalid > 0 && <p className="warn" role="status">{invalid === 1 ? "One driver has" : `${invalid} drivers have`} problems and {invalid === 1 ? "is" : "are"} left out until fixed.</p>}
          </section>
        )}

        <ScenarioResultView result={result} theme={theme} />
      </div>
    </div>
  );
}

function ScenarioList({ title, items, selected, select, empty }: { title: string; items: Scenario[]; selected: string; select: (id: string) => void; empty?: string }) {
  return (
    <div className="list">
      <h3 className="list-title">{title}</h3>
      {items.length === 0 && empty && <p className="muted small">{empty}</p>}
      <ul>
        {items.map((s) => (
          <li key={s.id}>
            <button type="button" className={`list-item ${s.id === selected ? "active" : ""}`} aria-current={s.id === selected} onClick={() => select(s.id)}>
              <span>{s.name}</span>
              <span className="muted small">{s.drivers.length === 0 ? "Forecast of record" : `${s.drivers.length} driver${s.drivers.length === 1 ? "" : "s"}`}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

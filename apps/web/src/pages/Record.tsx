import type { LabRow, RecordView } from "@dincharya/engine";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileUp, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { call, usePersonMutation, useStatus, useView } from "../api.ts";
import { Fields, NumberField, SaveButton, TextField } from "../components/Field.tsx";
import { Failed, Grid, Loading, Page, Panel } from "../components/Page.tsx";
import { SheetButton, TableButton } from "../components/SheetButton.tsx";
import { count, dayMonth, fixed, shortDate, signed } from "../format.ts";
import g from "./Record.module.css";
import s from "./section.module.css";

type Lab = RecordView["labs"][number];

const longDay = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
const SITES: Record<string, string> = {
  "waist-mid": "Waist, midway between rib and hip",
  stomach: "Waist at the navel",
  waist: "Waist, narrowest",
  hip: "Hip",
  chest: "Chest",
  neck: "Neck",
  "arm-left": "Upper arm, left",
  "arm-right": "Upper arm, right",
  "thigh-left": "Thigh, left",
  "thigh-right": "Thigh, right",
};
const FLAG_TONE: Record<string, "out" | undefined> = {
  low: "out",
  high: "out",
  "near low": undefined,
  "near high": undefined,
};

/** A write for `person`: the person on screen when the write was started, not when it goes out. */
const send = (person: string | null, path: string, method: string, body?: unknown): Promise<unknown> =>
  call(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }, person);

const nameOf = (site: string) => SITES[site] ?? site;
/** The day it is where the person is, as the portal says; the browser can be somewhere else. */
const useDay = () => useStatus().data?.profile.today ?? new Date().toISOString().slice(0, 10);

type Note = { text: string; bad?: boolean } | null;

/** What a form says when something went wrong. What went well is said by its button. */
function Said({ note }: { note: Note }) {
  return note ? (
    <p className={g.note} data-bad={note.bad || undefined} role={note.bad ? "alert" : "status"}>
      {note.text}
    </p>
  ) : null;
}

/** The lab's range as the middle 60% of the bar, with the value as a dot and the two limits under it. */
function RangeBar({ x }: { x: LabRow }) {
  if (x.position === null) return null;
  const at = Math.min(98, Math.max(2, 20 + x.position * 60));
  return (
    <span className={g.range} aria-hidden="true">
      <i />
      <b style={{ left: `${at}%` }} data-out={x.flag === "low" || x.flag === "high" || undefined} />
      <small style={{ left: "20%" }}>{x.low}</small>
      <small style={{ left: "80%" }}>{x.high}</small>
    </span>
  );
}

function AddMeasurement({ last }: { last: Map<string, number> }) {
  const qc = useQueryClient();
  const [site, setSite] = useState("waist-mid");
  const [cm, setCm] = useState("");
  const today = useDay();
  const [date, setDate] = useState(today);
  const [note, setNote] = useState<Note>(null);
  const [saved, setSaved] = useState(0);
  const m = usePersonMutation(
    (who, b: { date: string; site: string; cm: number }) => send(who, "/api/records/measurement", "POST", b),
    {
      onSuccess: () => {
        setSaved(Date.now());
        setCm("");
        void qc.invalidateQueries();
      },
      onError: (e: Error) => setNote({ text: e.message, bad: true }),
    },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(cm);
    if (!(n >= 10 && n <= 300)) return setNote({ text: "Enter a length between 10 and 300 cm.", bad: true });
    setNote(null);
    m.mutate({ date, site, cm: n });
  };
  return (
    <form className={g.form} onSubmit={submit}>
      <fieldset className={g.sites}>
        <legend>Where</legend>
        {Object.entries(SITES).map(([k, label]) => (
          <label key={k}>
            <input type="radio" name="site" value={k} checked={site === k} onChange={() => setSite(k)} />
            {label}
          </label>
        ))}
      </fieldset>
      <Fields>
        <NumberField
          label="Length"
          unit="cm"
          step={0.5}
          start={last.get(site) ?? 80}
          min={10}
          max={300}
          value={cm}
          onChange={setCm}
          hint={last.has(site) ? `Last time ${fixed(last.get(site) ?? 0, 1)} cm` : undefined}
        />
        <TextField
          label="Date"
          type="date"
          value={date}
          max={today}
          onChange={(e) => setDate(e.target.value)}
          required
        />
      </Fields>
      {site === "waist-mid" && (
        <p className={s.quiet}>
          Measure midway between the lowest rib and the top of the hip bone, after breathing out, in the
          morning.
        </p>
      )}
      <Said note={note} />
      <SaveButton busy={m.isPending} busyText="Saving" done={saved} disabled={cm === ""}>
        Add measurement
      </SaveButton>
    </form>
  );
}

function ImportInBody() {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [file, setFile] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [saved, setSaved] = useState(0);
  const m = usePersonMutation(
    (who, t: string) =>
      send(who, "/api/records/inbody", "POST", { text: t }) as Promise<{ imported: number }>,
    {
      onSuccess: (r) => {
        setSaved(Date.now());
        setNote({ text: `${count(r.imported, "scan")} imported. They are on the Body page.` });
        setText("");
        setFile(null);
        void qc.invalidateQueries();
      },
      onError: (e: Error) =>
        setNote({ text: `${e.message}. Use the whole export, header row included.`, bad: true }),
    },
  );
  const take = (f: File | undefined) => {
    if (!f) return;
    setNote(null);
    setFile(f.name);
    void f.text().then(setText);
  };
  return (
    <form
      className={g.form}
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate(text);
      }}
    >
      <p className={s.prose}>
        In the InBody app, export your results as a .csv file. Scan in the morning, fasted, before training,
        so that scans can be compared.
      </p>
      <label
        className={g.drop}
        data-ready={file ? "" : undefined}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          take(e.dataTransfer.files[0]);
        }}
      >
        <FileUp size={26} strokeWidth={1.75} aria-hidden />
        <b>{file ?? "Choose the InBody export"}</b>
        <small>{file ? "Ready to import" : "or drop it here"}</small>
        <input
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          aria-label="InBody export"
          onChange={(e) => take(e.target.files?.[0])}
        />
      </label>
      <Said note={note} />
      <SaveButton
        busy={m.isPending}
        busyText="Importing"
        done={saved}
        doneText="Imported"
        disabled={text.length < 10}
      >
        Import scans
      </SaveButton>
    </form>
  );
}

interface Typed {
  key: number;
  test: string;
  value: string;
  unit: string;
  low: string;
  high: string;
}
const blank = (key: number): Typed => ({ key, test: "", value: "", unit: "", low: "", high: "" });
/** A result that can be saved has the name of its test and a value. */
const whole = (r: Typed) => r.test.trim() !== "" && r.value !== "";
/** What a lab report calls the common tests, to pick from while typing. */
const TESTS: Array<[string, string]> = [
  ["Haemoglobin", "g/L"],
  ["Ferritin", "ug/L"],
  ["HbA1c", "mmol/mol"],
  ["Total cholesterol", "mmol/L"],
  ["LDL cholesterol", "mmol/L"],
  ["HDL cholesterol", "mmol/L"],
  ["Triglycerides", "mmol/L"],
  ["Vitamin D", "nmol/L"],
  ["Vitamin B12", "ng/L"],
  ["TSH", "mU/L"],
  ["Creatinine", "umol/L"],
  ["ALT", "U/L"],
];

/** Results from a lab report, typed in: the test, its value and the range the lab gives for it. */
function AddBloodTest() {
  const qc = useQueryClient();
  const today = useDay();
  const [date, setDate] = useState(today);
  const [source, setSource] = useState("");
  const [rows, setRows] = useState([blank(0)]);
  const [note, setNote] = useState<Note>(null);
  const [saved, setSaved] = useState(0);
  // The rows that are on their way. One that is changed while they are is another row then.
  const sent = useRef<Typed[]>([]);
  const m = usePersonMutation((who, b: unknown) => send(who, "/api/records/lab", "POST", b), {
    onSuccess: () => {
      setSaved(Date.now());
      // What was not sent stays in the form: a result that is not whole, and one typed since.
      const gone = sent.current;
      setRows((all) => {
        const left = all.filter((r) => !gone.includes(r) && (r.test.trim() !== "" || r.value !== ""));
        return left.length ? left : [blank(Date.now())];
      });
      void qc.invalidateQueries();
    },
    onError: (e: Error) => setNote({ text: e.message, bad: true }),
  });
  const put = (key: number, change: Partial<Typed>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const filled = rows.filter(whole);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = (x: string) => (x.trim() === "" ? null : Number(x));
    const bad = filled.find((r) => {
      const [low, high] = [n(r.low), n(r.high)];
      return low !== null && high !== null && low > high;
    });
    if (bad)
      return setNote({ text: `${bad.test}: the lowest normal value is above the highest.`, bad: true });
    setNote(null);
    sent.current = filled;
    m.mutate({
      date,
      source,
      results: filled.map((r) => ({
        test: r.test.trim(),
        value: Number(r.value),
        unit: r.unit.trim(),
        low: n(r.low),
        high: n(r.high),
      })),
    });
  };
  return (
    <form className={g.form} onSubmit={submit}>
      <Fields>
        <TextField
          label="Date of the test"
          type="date"
          value={date}
          max={today}
          onChange={(e) => setDate(e.target.value)}
          required
        />
        <TextField
          label="Where"
          value={source}
          placeholder="for example, your doctor"
          maxLength={200}
          onChange={(e) => setSource(e.target.value)}
        />
      </Fields>
      <datalist id="lab-tests">
        {TESTS.map(([t]) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <ol className={g.typed}>
        {rows.map((r, i) => (
          <li key={r.key}>
            <TextField
              label={i === 0 ? "Test" : `Test ${i + 1}`}
              value={r.test}
              list="lab-tests"
              maxLength={200}
              onChange={(e) => {
                const unit = TESTS.find(([t]) => t === e.target.value)?.[1];
                put(r.key, { test: e.target.value, ...(unit && !r.unit ? { unit } : {}) });
              }}
            />
            <TextField
              label="Result"
              type="number"
              step="any"
              inputMode="decimal"
              value={r.value}
              onChange={(e) => put(r.key, { value: e.target.value })}
            />
            <TextField
              label="Unit"
              value={r.unit}
              maxLength={50}
              onChange={(e) => put(r.key, { unit: e.target.value })}
            />
            <TextField
              label="Normal from"
              type="number"
              step="any"
              inputMode="decimal"
              value={r.low}
              onChange={(e) => put(r.key, { low: e.target.value })}
            />
            <TextField
              label="to"
              type="number"
              step="any"
              inputMode="decimal"
              value={r.high}
              onChange={(e) => put(r.key, { high: e.target.value })}
            />
          </li>
        ))}
      </ol>
      <button type="button" className={g.more} onClick={() => setRows((all) => [...all, blank(Date.now())])}>
        <Plus size={16} strokeWidth={2.5} aria-hidden /> Another result
      </button>
      <p className={s.quiet}>
        Copy the range from the report: each laboratory has its own. A later entry for the same day joins this
        one.
      </p>
      <Said note={note} />
      <SaveButton busy={m.isPending} busyText="Saving" done={saved} disabled={filled.length === 0}>
        {filled.length > 1 ? `Add ${filled.length} results` : "Add result"}
      </SaveButton>
    </form>
  );
}

/** Takes a record away for good, after a second tap. */
function Remove({ id, what }: { id: string; what: string }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const del = usePersonMutation(
    (who, x: string) => send(who, `/api/records/${encodeURIComponent(x)}`, "DELETE"),
    { onSuccess: () => void qc.invalidateQueries() },
  );
  return asking ? (
    <span className={g.confirm}>
      <button type="button" data-danger disabled={del.isPending} onClick={() => del.mutate(id)}>
        Remove for good
      </button>
      <button type="button" onClick={() => setAsking(false)}>
        Keep
      </button>
    </span>
  ) : (
    <button type="button" className={g.remove} onClick={() => setAsking(true)} aria-label={`Remove ${what}`}>
      <Trash2 size={17} strokeWidth={2} aria-hidden />
    </button>
  );
}

const valueText = (x: LabRow) => `${x.value ?? x.text ?? "no result"}`;

/** One blood test: how many results sit where, then each that needs a look. */
function BloodTest({ r }: { r: Lab }) {
  const all: Array<[string, number, string]> = [
    ["outside the range", r.outside, "var(--out)"],
    ["near an edge", r.near, "var(--caution)"],
    ["in range", r.inside, "var(--band-edge)"],
    ["without a range", r.unjudged, "var(--s-mute)"],
  ];
  const parts = all.filter(([, n]) => n > 0);
  return (
    <Panel
      title={`Blood test, ${longDay(r.date)}`}
      note={r.source}
      aside={
        <TableButton title={`All ${r.total} results`}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">Test</th>
                <th scope="col">Result</th>
                <th scope="col">Lab range</th>
                <th scope="col">Where it sits</th>
              </tr>
            </thead>
            {r.panels.map((p) => (
              <tbody key={p.panel}>
                <tr>
                  <th scope="colgroup" colSpan={4}>
                    {p.panel} {p.comment && <small>{p.comment}</small>}
                  </th>
                </tr>
                {p.rows.map((x) => (
                  <tr key={x.test}>
                    <th scope="row">{x.test}</th>
                    <td>
                      <b>{valueText(x)}</b> {x.unit}
                    </td>
                    <td>{x.low !== null && x.high !== null ? `${x.low}-${x.high}` : ""}</td>
                    <td data-tone={FLAG_TONE[x.flag]}>{x.flag}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          <p className={g.tableFoot}>
            Remove this blood test <Remove id={r.id} what={`the blood test of ${longDay(r.date)}`} />
          </p>
        </TableButton>
      }
    >
      <div className={g.split} role="img" aria-label={parts.map(([k, n]) => `${n} ${k}`).join(", ")}>
        {parts.map(([k, n, c]) => (
          <i key={k} style={{ flexGrow: n, background: c }} />
        ))}
      </div>
      <ul className={s.key}>
        {parts.map(([k, n, c]) => (
          <li key={k}>
            <i style={{ background: c }} /> {n} {k}
          </li>
        ))}
      </ul>
      {r.flagged.length > 0 && (
        <ul className={g.results} aria-label="Results outside their range or near its edge">
          {r.flagged.map((x) => (
            <li key={x.test} data-tone={FLAG_TONE[x.flag]}>
              <header>
                <b>{x.test}</b>
                <em>{x.flag}</em>
              </header>
              <p>
                <strong>{valueText(x)}</strong> <small>{x.unit}</small>
              </p>
              <RangeBar x={x} />
              {x.comment && <small>{x.comment}</small>}
            </li>
          ))}
        </ul>
      )}
      {(r.questions.length > 0 || r.notTested.length > 0) && (
        <div className={g.ask}>
          {r.questions.length > 0 && (
            <section>
              <h3>To raise with your doctor</h3>
              <ul>
                {r.questions.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </section>
          )}
          {r.notTested.length > 0 && (
            <section>
              <h3>Not tested</h3>
              <p>
                {r.notTested.map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </p>
            </section>
          )}
        </div>
      )}
      <p className={s.quiet}>
        Ranges are the laboratory's own. This page records results and is not a diagnosis; your doctor decides
        on any test or treatment.
      </p>
    </Panel>
  );
}

/** The newest length of each place, and how it changed since the one before. */
function Measurements({ v }: { v: RecordView }) {
  const sites = new Map<string, RecordView["measurements"]>();
  for (const m of v.measurements) sites.set(m.site, [...(sites.get(m.site) ?? []), m]);
  return (
    <Panel
      title="Measurements"
      id="measure"
      aside={
        v.measurements.length > 0 && (
          <TableButton title="All measurements">
            <table className={s.table}>
              <thead>
                <tr>
                  <th scope="col">Place</th>
                  <th scope="col">Length</th>
                  <th scope="col">Date</th>
                  <th scope="col">Source</th>
                  <th scope="col">
                    <span className="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {v.measurements.map((m) => (
                  <tr key={m.id}>
                    <th scope="row">{nameOf(m.site)}</th>
                    <td>{fixed(m.cm, 1)} cm</td>
                    <td>{shortDate(m.date)}</td>
                    <td>{m.source}</td>
                    <td>
                      <Remove id={m.id} what={`${nameOf(m.site)} of ${shortDate(m.date)}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableButton>
        )
      }
    >
      {sites.size === 0 ? (
        <p className={s.prose}>No measurement yet. The waist, midway between rib and hip, says most.</p>
      ) : (
        <dl className={g.tiles}>
          {[...sites].map(([site, [now, before]]) =>
            now ? (
              <div key={site}>
                <dt>{nameOf(site)}</dt>
                <dd>
                  {fixed(now.cm, 1)} <small>cm</small>
                </dd>
                <small>
                  {dayMonth(now.date)}
                  {before ? `, ${signed(now.cm - before.cm, 1)} cm` : ""}
                </small>
              </div>
            ) : null,
          )}
        </dl>
      )}
    </Panel>
  );
}

/** How far back each signal goes, on one line of time. */
function Coverage({ v }: { v: RecordView }) {
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
  const from = Math.min(...v.coverage.map((c) => (c.first ? day(c.first) : Number.POSITIVE_INFINITY)));
  const all = Math.max(1, day(v.date) - from);
  return (
    <Panel title="What Dincharya holds">
      <ul className={g.coverage}>
        {v.coverage.map((c) => (
          <li key={c.label}>
            <b>{c.label}</b>
            <span aria-hidden="true">
              {c.first && c.last && (
                <i
                  style={{
                    left: `${((day(c.first) - from) / all) * 100}%`,
                    width: `${Math.max(2, ((day(c.last) - day(c.first)) / all) * 100)}%`,
                    // The more days are missing in it, the paler the bar.
                    opacity: 0.35 + 0.65 * Math.min(1, c.days / (day(c.last) - day(c.first) + 1)),
                  }}
                />
              )}
            </span>
            <small>{c.first ? `${count(c.days, "day")} since ${dayMonth(c.first)}` : "none yet"}</small>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function RecordPage() {
  const q = useView<RecordView>("record");
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  const lab = v.labs[0];
  const some = (n: number, text: string) => (n ? `${n} ${text}` : "");
  const found = lab
    ? [
        some(lab.flagged.filter((x) => x.flag === "low").length, "below range"),
        some(lab.flagged.filter((x) => x.flag === "high").length, "above range"),
        some(lab.near, "inside but near an edge"),
        some(lab.unjudged, "without a range"),
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const lead = lab
    ? `Blood test of ${longDay(lab.date)}: ${found ? `${found}, of ${count(lab.total, "result")}` : lab.total === 1 ? "the 1 result is in range" : `all ${lab.total} results are in range`}.`
    : "Blood tests, body scans and measurements, kept in one place.";
  const last = new Map<string, number>();
  for (const m of v.measurements) if (!last.has(m.site)) last.set(m.site, m.cm);
  const plus = <Plus size={17} strokeWidth={2.5} aria-hidden />;
  return (
    <Page
      title="Record"
      lead={lead}
      controls={
        <div className={g.adds}>
          <SheetButton kind="pill" label="Add a blood test" text="Blood test" icon={plus}>
            <AddBloodTest />
          </SheetButton>
          <SheetButton kind="pill" label="Add a measurement" text="Tape" icon={plus}>
            <AddMeasurement last={last} />
          </SheetButton>
          <SheetButton kind="pill" label="Import a body scan" text="Scan" icon={plus}>
            <ImportInBody />
          </SheetButton>
        </div>
      }
    >
      {v.labs.map((r) => (
        <BloodTest key={r.id} r={r} />
      ))}
      <Grid>
        <Measurements v={v} />
        <Panel title="Body scans" id="scans">
          <p className={g.scans}>
            <strong>{v.scans.length}</strong>
            <span>
              {v.scans[0] ? `The latest on ${dayMonth(v.scans[0].date)}.` : "No scan yet."}{" "}
              {v.scans.length > 0 && <Link to="/body">See them on Body</Link>}
            </span>
          </p>
        </Panel>
      </Grid>
      <Coverage v={v} />
    </Page>
  );
}

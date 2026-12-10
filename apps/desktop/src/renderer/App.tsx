import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { AddResult, DeployOptions, GameSummary, ModView, Overview } from '../shared/types';
import { api, AppError, pathForFile } from './api';

interface DialogSpec {
  title: string;
  body: ReactNode;
  confirm: string;
  danger?: boolean;
  /** null = no cancel button (info dialog) */
  cancel?: string | null;
  resolve: (ok: boolean) => void;
}
type Notice = { kind: 'ok' | 'err'; text: string } | null;

function describe(e: unknown): string {
  if (e instanceof AppError) {
    if (e.info.name === 'UnrecognizedLayoutError') {
      return `${e.info.message}. The archive has no recognisable game folders and no files with a known type. Install it manually or tell me which mod this is.`;
    }
    return e.info.message;
  }
  return e instanceof Error ? e.message : String(e);
}

const fileList = (paths: string[], max = 15) => (
  <ul className="mono">
    {paths.slice(0, max).map((p) => (
      <li key={p}>{p}</li>
    ))}
    {paths.length > max && <li>…and {paths.length - max} more</li>}
  </ul>
);

export default function App() {
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [ov, setOv] = useState<Overview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const game = games?.find((g) => g.id === gameId) ?? null;

  const ask = useCallback(
    (spec: Omit<DialogSpec, 'resolve'>) =>
      new Promise<boolean>((res) =>
        setDialog({ ...spec, resolve: (v) => { setDialog(null); res(v); } }),
      ),
    [],
  );

  const refresh = useCallback(async (id: string | null = gameId) => {
    if (!id) return;
    setOv(await api.overview(id));
  }, [gameId]);

  const run = useCallback(
    async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(label);
      try {
        return await fn();
      } catch (e) {
        setNotice({ kind: 'err', text: describe(e) });
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  // First load
  useEffect(() => {
    void run('Loading…', async () => {
      const list = await api.listGames();
      setGames(list);
      const first = list[0];
      if (first) {
        setGameId(first.id);
        if (first.gameRoot) setOv(await api.overview(first.id));
      }
    });
  }, [run]);

  /** Deploy, asking the user before anything risky (protected files, edited files). */
  const deployWithPrompts = useCallback(
    async (initial: DeployOptions = {}): Promise<boolean> => {
      if (!gameId) return false;
      let opts = initial;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await api.deploy(gameId, opts);
          return true;
        } catch (e) {
          if (e instanceof AppError && e.info.name === 'ProtectedPathError' && !opts.allowProtected) {
            const paths = (e.info.data as { paths: string[] }).paths;
            const ok = await ask({
              title: 'Mod changes protected game files',
              body: (<><p>These base-game files would be replaced. The originals are backed up and restored when you disable the mod, but a bad file here can stop the game from starting.</p>{fileList(paths)}</>),
              confirm: 'Replace them',
              danger: true,
            });
            if (!ok) return false;
            opts = { ...opts, allowProtected: true };
          } else if (e instanceof AppError && e.info.name === 'DriftError' && opts.onDrift !== 'overwrite') {
            const drifted = (e.info.data as { drifted: { path: string; kind: string }[] }).drifted;
            const ok = await ask({
              title: 'Files were changed outside the manager',
              body: (<><p>Steam "verify files", a game update or a manual edit changed these files since they were deployed. Continuing will overwrite those changes.</p>{fileList(drifted.map((d) => d.path))}</>),
              confirm: 'Overwrite them',
              danger: true,
            });
            if (!ok) return false;
            opts = { ...opts, onDrift: 'overwrite' };
          } else {
            throw e;
          }
        }
      }
      return false;
    },
    [gameId, ask],
  );

  const applyIfAuto = useCallback(async () => {
    const cur = gameId ? await api.overview(gameId) : null;
    if (cur?.settings.autoApply) await deployWithPrompts();
  }, [gameId, deployWithPrompts]);

  // ---- actions -------------------------------------------------------------------------------

  const chooseRoot = (root: string) =>
    run('Checking folder…', async () => {
      await api.setGameRoot(gameId!, root);
      setGames(await api.listGames());
      await refresh();
    });

  const addPaths = (paths: string[]) => {
    if (!paths.length || !gameId) return;
    void run('Installing…', async () => {
      const results: AddResult[] = await api.addArchives(gameId, paths);
      const ok = results.filter((r) => r.ok);
      const bad = results.filter((r) => !r.ok);
      await applyIfAuto();
      await refresh();
      const parts: string[] = [];
      if (ok.length) parts.push(`Installed ${ok.map((r) => `${r.name} (${r.fileCount} files)`).join(', ')}.`);
      for (const r of bad) parts.push(`${r.path.split(/[\\/]/).pop()}: ${r.error?.message ?? 'failed'}`);
      setNotice({ kind: bad.length ? 'err' : 'ok', text: parts.join('  ') });
    });
  };

  const addFromPicker = async () => addPaths(await api.pickArchives());

  const toggle = (m: ModView) =>
    run('Applying…', async () => {
      await api.setEnabled(gameId!, m.id, !m.enabled);
      await applyIfAuto();
      await refresh();
    });

  const move = (m: ModView, d: 'up' | 'down') =>
    run('Applying…', async () => {
      await api.moveMod(gameId!, m.id, d);
      await applyIfAuto();
      await refresh();
    });

  const remove = (m: ModView) =>
    run('Removing…', async () => {
      const ok = await ask({
        title: `Remove "${m.name}"?`,
        body: <p>The mod is disabled, its files are removed from the game folder (originals restored) and it is deleted from the library.</p>,
        confirm: 'Remove',
        danger: true,
      });
      if (!ok) return;
      await api.setEnabled(gameId!, m.id, false);
      if (await deployWithPrompts()) await api.removeMod(gameId!, m.id);
      await refresh();
    });

  const applyNow = () =>
    run('Applying…', async () => {
      const ok = await deployWithPrompts();
      await refresh();
      if (ok) setNotice({ kind: 'ok', text: 'Game folder is up to date.' });
    });

  const purge = () =>
    run('Restoring vanilla…', async () => {
      const ok = await ask({
        title: 'Restore the game to vanilla?',
        body: <p>Every mod file is removed and every replaced original is put back. Your mod list and enabled flags are kept, so you can re-apply afterwards.</p>,
        confirm: 'Restore vanilla',
        danger: true,
      });
      if (!ok) return;
      const done = await deployWithPrompts({ vanilla: true });
      await refresh();
      if (done) setNotice({ kind: 'ok', text: 'Game restored to vanilla. Mods stay listed (enabled mods are applied again with “Apply changes”).' });
    });

  const verify = () =>
    run('Verifying…', async () => {
      const drift = await api.verify(gameId!);
      await ask({
        title: drift.length ? `${drift.length} file(s) differ from what was deployed` : 'Everything matches',
        body: drift.length ? (
          <><p>Missing or edited since deployment:</p>{fileList(drift.map((d) => `${d.path}  (${d.kind}, from ${d.owner})`), 30)}</>
        ) : (<p>All deployed files are present and unmodified.</p>),
        confirm: 'OK',
        cancel: null,
      });
    });

  // ---- render ----------------------------------------------------------------------------------

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!ov) return;
    addPaths(Array.from(e.dataTransfer.files).map((f) => pathForFile(f)).filter(Boolean));
  };

  if (!games) return <div className="setup">{busy ? <><span className="spin" />{busy}</> : notice?.text}</div>;

  return (
    <div
      className="app"
      onDragOver={(e) => { e.preventDefault(); if (ov) setDragging(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={onDrop}
    >
      {dragging && <div className="drop">Drop archives to install</div>}

      <div className="top">
        <h1>{game?.name ?? 'Mod Manager'}</h1>
        {ov ? (
          <>
            <span className="path" title={ov.gameRoot}>{ov.gameRoot}</span>
            <button onClick={() => void api.openPath(ov.gameRoot)}>Game folder</button>
            <button onClick={() => void api.openPath(ov.dataDir)}>Manager data</button>
            <button onClick={() => run('Checking…', async () => { setOv(null); setGames(await api.listGames()); })}>Change game folder…</button>
          </>
        ) : <span className="spacer" />}
      </div>

      {notice && (
        <div className="banners">
          <div className={`banner ${notice.kind}`}>
            <span className="grow">{notice.text}</span>
            <button className="icon" onClick={() => setNotice(null)}>✕</button>
          </div>
        </div>
      )}

      {!ov && game && <Setup game={game} busy={!!busy} onPick={chooseRoot} onBrowse={async () => { const p = await api.pickFolder(); if (p) await chooseRoot(p); }} onRescan={() => run('Scanning…', async () => setGames(await api.redetect()))} />}

      {ov && (
        <>
          <div className="banners">
            {ov.gameRunning && <div className="banner warn"><span className="grow">The game is running. Close it before applying changes.</span></div>}
            {ov.build.changed && (
              <div className="banner warn">
                <span className="grow">The game was updated since mods were deployed (build {ov.build.saved} → {ov.build.current}). Run Verify; files the update replaced may have been changed.</span>
                <button onClick={() => run('Saving…', async () => { await api.acknowledgeBuild(gameId!); await refresh(); })}>Dismiss</button>
              </div>
            )}
            {ov.missing.length > 0 && (
              <div className="banner warn">
                <span className="grow">
                  Missing required frameworks:{' '}
                  {ov.missing.map((m, i) => (
                    <span key={m.modId + m.framework}>
                      {i > 0 && ', '}
                      {m.modName} needs {m.url ? <a onClick={() => void api.openExternal(m.url!)}>{m.frameworkName}</a> : m.frameworkName}
                    </span>
                  ))}
                </span>
              </div>
            )}
            {ov.pending.writes + ov.pending.removes > 0 && (
              <div className="banner">
                <span className="grow">
                  Pending: {ov.pending.writes} file(s) to write, {ov.pending.removes} to remove.
                  {!ov.settings.autoApply && ' Auto-apply is off.'}
                </span>
                <button className="primary" disabled={!!busy} onClick={() => void applyNow()}>Apply changes</button>
              </div>
            )}
          </div>

          <div className="list">
            {ov.mods.length === 0 && (
              <div className="empty">
                <p>No mods yet.</p>
                <p>Drag mod archives (.zip / .7z) onto this window, or</p>
                <button className="primary" onClick={() => void addFromPicker()}>Add mod archives…</button>
              </div>
            )}
            {ov.mods.map((m, i) => (
              <ModRow
                key={m.id}
                mod={m}
                first={i === 0}
                last={i === ov.mods.length - 1}
                open={expanded === m.id}
                busy={!!busy}
                onOpen={() => setExpanded(expanded === m.id ? null : m.id)}
                onToggle={() => void toggle(m)}
                onMove={(d) => void move(m, d)}
                onRemove={() => void remove(m)}
                onLink={(u) => void api.openExternal(u)}
              />
            ))}
          </div>

          <div className="bottom">
            <button className="primary" disabled={!!busy} onClick={() => void addFromPicker()}>Add mod…</button>
            <button disabled={!!busy} onClick={() => void verify()}>Verify</button>
            <button className="danger" disabled={!!busy} onClick={() => void purge()}>Restore vanilla</button>
            <span className="grow">{busy ? <><span className="spin" />{busy}</> : `${ov.mods.length} mod(s) · top of the list wins conflicts`}</span>
            <label title="Apply changes to the game folder right after each toggle">
              <input type="checkbox" checked={ov.settings.autoApply} onChange={(e) => void run('Saving…', async () => { await api.setAutoApply(e.target.checked); await refresh(); })} /> Auto-apply
            </label>
          </div>
        </>
      )}

      {dialog && (
        <div className="overlay">
          <div className="modal">
            <h2>{dialog.title}</h2>
            <div className="body">{dialog.body}</div>
            <div className="buttons">
              {dialog.cancel !== null && <button onClick={() => dialog.resolve(false)}>{dialog.cancel ?? 'Cancel'}</button>}
              <button className={dialog.danger ? 'danger' : 'primary'} onClick={() => dialog.resolve(true)}>{dialog.confirm}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Setup(props: { game: GameSummary; busy: boolean; onPick: (root: string) => void; onBrowse: () => void; onRescan: () => void }) {
  const { game } = props;
  return (
    <div className="setup">
      <h2>Where is {game.name} installed?</h2>
      {game.detected.length === 0 && <p style={{ color: 'var(--mut)' }}>No installs were found automatically. Browse to the game folder (the one containing <code>bin</code> and <code>archive</code>).</p>}
      {game.detected.map((d) => (
        <div className="install" key={d.root}>
          <span className="badge">{d.store}</span>
          <span className="p" title={d.root}>{d.root}</span>
          <button className="primary" disabled={props.busy} onClick={() => props.onPick(d.root)}>Use this</button>
        </div>
      ))}
      <p>
        <button disabled={props.busy} onClick={props.onBrowse}>Browse…</button>{' '}
        <button disabled={props.busy} onClick={props.onRescan}>Scan again</button>
      </p>
    </div>
  );
}

function ModRow(props: {
  mod: ModView; first: boolean; last: boolean; open: boolean; busy: boolean;
  onOpen: () => void; onToggle: () => void; onMove: (d: 'up' | 'down') => void; onRemove: () => void; onLink: (url: string) => void;
}) {
  const { mod: m } = props;
  return (
    <div className={`mod ${m.enabled ? '' : 'off'}`}>
      <div className="row">
        <input type="checkbox" checked={m.enabled} disabled={props.busy} onChange={props.onToggle} />
        <span className="name" title={m.name} onClick={props.onOpen}>{m.name}</span>
        {m.requires.map((r) => (
          <span key={r.id} className={`badge ${r.missing ? 'missing' : 'fw'}`} title={r.missing ? `${r.name} is not installed` : `Requires ${r.name}`}>
            {r.missing ? '⚠ ' : ''}{r.name}
          </span>
        ))}
        {m.overridden.length > 0 && <span className="badge pending" title="Some files are replaced by a higher-priority mod">{m.overridden.length} overridden</span>}
        <span className="badge">{m.fileCount} files</span>
        <span className={`badge ${m.status}`}>{m.status === 'deployed' ? 'applied' : m.status === 'pending' ? 'pending' : 'off'}</span>
        <button className="icon" disabled={props.busy || props.first} onClick={() => props.onMove('up')} title="Higher priority">▲</button>
        <button className="icon" disabled={props.busy || props.last} onClick={() => props.onMove('down')} title="Lower priority">▼</button>
        <button className="icon danger" disabled={props.busy} onClick={props.onRemove} title="Remove mod">✕</button>
      </div>
      {props.open && (
        <div className="details">
          {m.overridden.length > 0 && (<><div>Replaced by other mods:</div>{fileList(m.overridden.map((o) => `${o.path}  →  ${o.winner}`), 20)}</>)}
          <div>Files ({m.fileCount}):</div>
          {fileList(m.files, 40)}
          {m.requires.filter((r) => r.missing && r.url).map((r) => (
            <div key={r.id}><a onClick={() => props.onLink(r.url!)}>Get {r.name}</a></div>
          ))}
        </div>
      )}
    </div>
  );
}

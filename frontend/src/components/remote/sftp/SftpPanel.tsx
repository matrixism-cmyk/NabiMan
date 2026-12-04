import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../../shared/i18n';
import RailContextMenu from '../RailContextMenu';
import AttrsDialog from './AttrsDialog';
import PropertiesDialog from './PropertiesDialog';
import { sftpMenu } from './sftpMenu';
import PreviewDialog from './preview/PreviewDialog';
import { previewOf } from './preview/previewKinds';
import { useModuleVisible } from '../../../shared/modules';
import SftpList, { Editing } from './SftpList';
import SftpTransfers from './SftpTransfers';
import { sortEntries, useColumns } from './sftpColumns';
import { useTransfers } from './useTransfers';
import { useDragOut } from './useDragOut';
import { draggingDesktopFiles, draggingFrom, draggingOwnRows, droppedRows, startDragging, stopDragging, takeDrop } from './sftpDrop';
import { askAndCopy, useCopies } from './sftpCopy';
import { useAutoRefresh } from './useAutoRefresh';
import { useUploadPickers } from './useUploadPickers';
import {
  baseName, isFolder, joinPath, listDir, makeDir, movePath, removePath, SftpEntry, SftpListing, SftpSource, shellQuote,
} from './sftpApi';
import { zoomStyle } from '../panelZoom';
import { confirmDialog } from '../../../shared/ui/ConfirmDialog';

interface Props {
  source: SftpSource;
  serverName: string;
  /** Types text into the terminal next to the panel; absent when there is
   *  no terminal, as on a server reached only for its files. */
  onInsert?: (text: string) => void;
  /** Folds the panel away; absent when the panel is the whole view. */
  onClose?: () => void;
  /** A folder to show instead of the remembered one, and a file in it to preview: a link to a file, a path picked in the terminal. */
  goTo?: { path: string; preview?: string } | null;
}

const read = (key: string) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
const parentOf = (path: string) => {
  const trimmed = path.replace(/\/+$/, '');
  const at = trimmed.lastIndexOf('/');
  return at <= 0 ? '/' : trimmed.slice(0, at);
};

interface Menu { x: number; y: number; entry?: SftpEntry; opener: HTMLElement | null }

/**
 * The files of a saved server, beside its terminal. Desktop files dropped on
 * it are uploaded (folders too), rows dragged onto a folder are moved there,
 * and rows dragged onto the terminal type their paths.
 */
export default function SftpPanel({ source, serverName, onInsert, onClose, goTo }: Props) {
  const { t } = useT();
  const pathKey = `nabiman_sftp_path_${source.key}`;
  const [listing, setListing] = useState<SftpListing | null>(null);
  const writable = source.writable && listing?.may?.write !== false;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showHidden, setShowHidden] = useState(() => read('nabiman_sftp_hidden') === '1');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [attrsFor, setAttrsFor] = useState<SftpEntry[] | null>(null);
  const [propsFor, setPropsFor] = useState<string[] | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const current = useRef('');
  const listRef = useRef<HTMLDivElement>(null);

  // `silent`: a background poll — no spinner, keep the old listing on failure.
  const load = useCallback(async (path: string, fallbackHome = false, silent = false): Promise<SftpListing | null> => {
    if (!silent) { setLoading(true); setError(''); }
    try {
      const res = await listDir(source, path);
      if (res.success && res.data) {
        if (res.data.path !== current.current) setSelected(new Set());
        current.current = res.data.path;
        setListing(res.data);
        setError('');
        write(pathKey, res.data.path);
        return res.data;
      } else if (fallbackHome && path) {
        await load('', false); // the remembered folder is gone: go home
      } else if (!silent) {
        setError(res.message || t('common.error'));
      }
    } catch (e) {
      if (!silent) setError(e instanceof Error ? e.message : t('common.error'));
    } finally {
      if (!silent) setLoading(false);
    }
    return null;
  }, [source, pathKey, t]);

  // The remembered folder — or the one asked for, with its file shown once the folder is read.
  useEffect(() => {
    let live = true;
    load(goTo?.path || read(pathKey), true).then((got) => {
      if (!live || !goTo?.preview) return;
      if (got?.entries.some((e) => e.name === goTo.preview && !isFolder(e))) setPreviewing(goTo.preview);
      else setError(t('sftp.linkMissing', { name: goTo.preview }));
    });
    return () => { live = false; };
  }, [load, pathKey, goTo, t]);

  // Quietly re-read the current folder so outside changes show (useAutoRefresh).
  const { on: auto, toggle: toggleAuto } = useAutoRefresh(
    () => load(current.current, false, true), () => editing !== null || menu !== null, 'nabiman_sftp_auto');
  const refresh = useCallback(() => load(current.current), [load]);
  const transfers = useTransfers(source, useCallback((dir: string) => {
    if (dir === current.current) refresh();
  }, [refresh]), listing?.may?.upload_limit);

  // Copies from other servers' panels landing here; an account's panel only.
  const copyScope = source.shareKey || listing?.may?.copy === false ? undefined : source.scope;
  const copies = useCopies(copyScope, useCallback((dir: string) => {
    if (dir === current.current) refresh();
  }, [refresh]));
  const dragOut = useDragOut(source);
  const here = listing?.path || '';
  const pickers = useUploadPickers((dropped) => transfers.upload(here, dropped));
  const pathOf = useCallback((name: string) => joinPath(current.current, name), []);
  const columns = useColumns(source, (why) => setError(`${t('sftp.columnsSaveFailed')}${why ? ` (${why})` : ''}`));
  const visible = useMemo(
    () => sortEntries((listing?.entries || []).filter((e) => showHidden || !e.name.startsWith('.')), columns.state.sort),
    [listing, showHidden, columns.state.sort],
  );
  const chosen = visible.filter((e) => selected.has(e.name));
  const report = (failures: string[], success: string) => {
    if (failures.length) setError(failures.slice(0, 3).join(' · '));
    else setNotice(success);
    window.setTimeout(() => setNotice(''), 4000);
  };

  // Files that can be shown in place, in list order, for stepping through.
  const office = useModuleVisible('preview');
  const previewable = useMemo(() => visible.filter((e) => !isFolder(e) && previewOf(e.name, office)), [visible, office]);
  // A file asked for by name is shown even when the list hides it (a dot file).
  const asked = previewing && !previewable.some((e) => e.name === previewing)
    ? (listing?.entries || []).filter((e) => e.name === previewing && !isFolder(e)) : [];
  const previewFiles = asked.length ? asked : previewable;
  const open = (entry: SftpEntry) => {
    if (isFolder(entry)) load(pathOf(entry.name));
    else if (previewOf(entry.name, office)) setPreviewing(entry.name);
    else transfers.download([{ path: pathOf(entry.name) }]);
  };
  const moveInto = async (paths: string[], dir: string) => {
    const failures: string[] = [];
    let moved = 0;
    for (const path of paths) {
      if (parentOf(path) === dir.replace(/\/+$/, '') || path === dir) continue;
      const res = await movePath(source, path, joinPath(dir, baseName(path)));
      if (res.success) moved += 1;
      else failures.push(`${baseName(path)}: ${res.message}`);
    }
    if (moved || failures.length) report(failures, t('sftp.moved', { count: moved, dir }));
    refresh();
  };
  const remove = async (entries: SftpEntry[]) => {
    if (!entries.length) return;
    const question = entries.length > 1 ? t('sftp.deleteMany', { count: entries.length })
      : isFolder(entries[0]) && entries[0].kind === 'dir' ? t('sftp.deleteFolder', { name: entries[0].name })
      : t('sftp.deleteFile', { name: entries[0].name });
    if (!(await confirmDialog({ message: question, danger: true, confirmLabel: t('common.delete'), items: entries.map((e) => (isFolder(e) ? `${e.name}/` : e.name)) }))) return;
    const failures: string[] = [];
    for (const entry of entries) {
      const res = await removePath(source, pathOf(entry.name));
      if (!res.success) failures.push(`${entry.name}: ${res.message}`);
    }
    report(failures, t('sftp.deleted', { count: entries.length - failures.length }));
    refresh();
  };

  const finishEdit = async (name: string | null) => {
    const edit = editing;
    setEditing(null);
    listRef.current?.focus();
    if (!edit || !name || name === edit.from) return;
    if (name.includes('/')) { setError(t('sftp.badName')); return; }
    const res = edit.mode === 'new'
      ? await makeDir(source, pathOf(name))
      : await movePath(source, pathOf(edit.from), pathOf(name));
    if (!res.success) setError(res.message || t('common.error'));
    else setSelected(new Set([name]));
    refresh();
  };

  const quoted = (entries: SftpEntry[]) => entries.map((e) => shellQuote(pathOf(e.name))).join(' ');

  const click = (e: React.MouseEvent, entry: SftpEntry) => {
    const name = entry.name;
    if (e.shiftKey && anchor.current) {
      const names = visible.map((v) => v.name);
      const [a, b] = [names.indexOf(anchor.current), names.indexOf(name)].sort((x, y) => x - y);
      if (a >= 0) { setSelected(new Set(names.slice(a, b + 1))); return; }
    }
    anchor.current = name;
    if (e.ctrlKey || e.metaKey) {
      setSelected((prev) => { const next = new Set(prev); if (!next.delete(name)) next.add(name); return next; });
    } else setSelected(new Set([name]));
  };

  const keyDown = (e: React.KeyboardEvent) => {
    if (editing) return;
    const names = visible.map((v) => v.name);
    const at = anchor.current ? names.indexOf(anchor.current) : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = names[Math.max(0, Math.min(names.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) { anchor.current = next; setSelected(new Set([next])); }
    } else if (e.key === 'Enter' && chosen.length === 1) open(chosen[0]);
    else if (e.key === ' ' && chosen.length === 1 && !isFolder(chosen[0]) && previewOf(chosen[0].name, office)) {
      e.preventDefault();
      setPreviewing(chosen[0].name);
    }
    else if (e.key === 'Backspace' && listing?.parent) load(listing.parent);
    else if (e.key === 'Delete' && writable) remove(chosen);
    else if (e.key === 'F2' && writable && chosen.length === 1) setEditing({ mode: 'rename', from: chosen[0].name });
    else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setSelected(new Set(names));
    }
  };

  const dragStart = (e: React.DragEvent, entry: SftpEntry) => {
    const names = selected.has(entry.name) ? chosen.map((c) => c.name) : [entry.name];
    if (!selected.has(entry.name)) setSelected(new Set([entry.name]));
    const paths = names.map(pathOf);
    startDragging(e.dataTransfer, { base: source.base, scope: copyScope, name: serverName, paths });
    e.dataTransfer.setData('text/plain', paths.map(shellQuote).join(' '));
    e.dataTransfer.effectAllowed = 'copyMove';
    // A single file — or folder, as a ZIP — can also be dropped onto the desktop to save it.
    if (names.length === 1) dragOut.attach(e.dataTransfer, paths[0], isFolder(entry) ? `${entry.name}.zip` : entry.name);
  };

  const dragOver = (e: React.DragEvent, dir: string) => {
    // A browse-only link takes nothing in; rows still drag onto the terminal.
    if (!writable) return;
    const own = draggingOwnRows(e.dataTransfer);
    if (!own && !draggingDesktopFiles(e.dataTransfer)) return;
    // Rows from another place are copied here, when both sides are an account's.
    const from = own ? draggingFrom() : null;
    const across = Boolean(from?.base && from.base !== source.base);
    if (across && !(from?.scope && copyScope)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = own && !across ? 'move' : 'copy';
    if (dropOn !== dir) setDropOn(dir);
  };

  const drop = (e: React.DragEvent, dir: string) => {
    if (!writable) return;
    e.preventDefault();
    e.stopPropagation();
    setDropOn(null);
    if (draggingOwnRows(e.dataTransfer)) {
      const rows = droppedRows(e.dataTransfer);
      stopDragging();
      if (!rows.base || rows.base === source.base) moveInto(rows.paths, dir);
      else if (rows.scope && copyScope) {
        askAndCopy(rows, { scope: copyScope, name: serverName }, dir, t).then((r) => {
          if (r.copy) copies.track(r.copy);
          else if (r.error) setError(r.error);
        });
      }
    } else if (e.dataTransfer.types.includes('Files')) {
      const taken = takeDrop(e.dataTransfer);
      taken().then((dropped) => { if (dropped.files.length || dropped.dirs.length) transfers.upload(dir, dropped); });
    }
  };

  const menuItems = (entry?: SftpEntry) => sftpMenu({
    t, writable, here, chosen, selected, showHidden, canAttrs: Boolean(listing?.attrs), pathOf, quoted, onInsert,
    edit: setEditing, pickFiles: pickers.pickFiles, pickFolder: pickers.pickFolder, saveFolder: transfers.saveFolder,
    download: transfers.download, refresh, toggleHidden, preview: setPreviewing, office, open, attrs: setAttrsFor,
    properties: setPropsFor, remove,
  }, entry);

  const toggleHidden = () => setShowHidden((v) => { write('nabiman_sftp_hidden', v ? '0' : '1'); return !v; });

  const crumbs = here.split('/').filter(Boolean).reduce<{ name: string; path: string }[]>(
    (all, part) => [...all, { name: part, path: `${all.length ? all[all.length - 1].path : ''}/${part}` }],
    [{ name: '/', path: '/' }],
  );

  return (
    <aside className="sftp" data-zoom-key="sftp" style={zoomStyle('sftp')} aria-label={t('sftp.panelLabel', { name: serverName })}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn(null); }}>
      <div className="sftp-head">
        <strong>{t('sftp.title')}</strong>
        <div className="sftp-tools">
          <button type="button" onClick={() => listing?.parent && load(listing.parent)} disabled={!listing?.parent}
            title={t('sftp.up')} aria-label={t('sftp.up')}>↰</button>
          <button type="button" onClick={() => load('')} title={t('sftp.home')} aria-label={t('sftp.home')}>⌂</button>
          <button type="button" onClick={refresh} title={t('sftp.refresh')} aria-label={t('sftp.refresh')}>⟳</button>
          <button type="button" className={`sftp-auto ${auto ? 'is-on' : ''}`} aria-pressed={auto}
            onClick={toggleAuto} title={t(auto ? 'sftp.autoOn' : 'sftp.autoOff')} aria-label={t('sftp.auto')}>◉</button>
          {writable && (
            <>
              <button type="button" onClick={() => setEditing({ mode: 'new', from: '' })}
                title={t('sftp.newFolder')} aria-label={t('sftp.newFolder')}>＋</button>
              <button type="button" onClick={pickers.pickFiles} title={t('sftp.upload')} aria-label={t('sftp.upload')}>↑</button>
              <button type="button" onClick={pickers.pickFolder} title={t('sftp.uploadFolder')} aria-label={t('sftp.uploadFolder')}>⇪</button>
            </>
          )}
          <button type="button" className={showHidden ? 'is-on' : ''} onClick={toggleHidden}
            aria-pressed={showHidden} title={t('sftp.showHidden')} aria-label={t('sftp.showHidden')}>◌</button>
          {onClose && (
            <button type="button" className="sftp-hide" onClick={onClose}
              title={t('sftp.close')} aria-label={t('sftp.close')}>»</button>
          )}
        </div>
      </div>
      <nav className="sftp-crumbs" aria-label={t('sftp.location')} title={t('sftp.crumbsMenuHint')}
        onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, opener: e.currentTarget }); }}>
        {crumbs.map((c, i) => (
          <button type="button" key={c.path}
            className={`${i === crumbs.length - 1 ? 'is-here' : ''} ${dropOn === c.path ? 'is-drop' : ''}`}
            onClick={() => load(c.path)} onDragOver={(e) => dragOver(e, c.path)} onDrop={(e) => drop(e, c.path)}>
            {c.name}
          </button>
        ))}
      </nav>
      {(error || notice) && (
        <div className={`sftp-msg ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>
          <span>{error || notice}</span>
          {error && <button type="button" className="sftp-link" onClick={() => { setError(''); refresh(); }}>{t('sftp.retry')}</button>}
        </div>
      )}
      <div
        ref={listRef}
        className={`sftp-body ${dropOn === here ? 'is-drop' : ''} ${loading ? 'is-loading' : ''}`}
        tabIndex={0}
        onKeyDown={keyDown}
        onClick={(e) => { if (e.target === e.currentTarget) setSelected(new Set()); }}
        onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, opener: listRef.current }); }}
        onDragOver={(e) => dragOver(e, here)}
        onDrop={(e) => drop(e, here)}
      >
        {!listing && loading && <p className="sftp-empty">{t('sftp.connecting')}</p>}
        {listing && (
          <SftpList entries={visible} columns={columns} parent={listing.parent} selected={selected} dropOn={dropOn}
            editing={editing} pathOf={pathOf} onClick={click} onOpen={open}
            onUp={() => listing.parent && load(listing.parent)}
            onMenu={(e, entry) => {
              e.preventDefault();
              e.stopPropagation();
              if (!selected.has(entry.name)) { anchor.current = entry.name; setSelected(new Set([entry.name])); }
              setMenu({ x: e.clientX, y: e.clientY, entry, opener: e.currentTarget as HTMLElement });
            }}
            onDragStart={dragStart} onDragOverDir={dragOver} onDropDir={drop} onEditDone={finishEdit}
            onDragEnd={(entry) => { stopDragging(); dragOut.spent(pathOf(entry.name)); }}
            onPrefetch={(entry, now) => dragOut.prefetch(pathOf(entry.name), now)} />
        )}
        {listing && !visible.length && !editing && (
          <p className="sftp-empty">{t(writable ? 'sftp.empty' : 'sftp.emptyReadOnly')}</p>
        )}
        {listing?.truncated && <p className="sftp-empty">{t('sftp.truncated', { count: listing.entries.length })}</p>}
      </div>
      <SftpTransfers rows={[...transfers.rows, ...copies.rows]}
        onCancel={(id) => (typeof id === 'string' ? copies.cancel(id) : transfers.cancel(id))}
        onClear={() => { transfers.clearFinished(); copies.clearFinished(); }} />
      {chosen.length > 1 && <p className="sftp-hint">{t('sftp.selected', { count: chosen.length })}</p>}
      {pickers.inputs}
      {menu && (
        <RailContextMenu x={menu.x} y={menu.y} opener={menu.opener}
          title={menu.entry ? (chosen.length > 1 ? t('sftp.selected', { count: chosen.length }) : menu.entry.name) : here}
          items={menuItems(menu.entry)} onClose={() => setMenu(null)} />
      )}
      {previewing && listing && (
        <PreviewDialog source={source} dir={listing.path} files={previewFiles} start={previewing}
          onDownload={(e) => transfers.download([{ path: pathOf(e.name) }])}
          onClose={() => { setPreviewing(null); listRef.current?.focus(); }} />
      )}
      {propsFor && (
        <PropertiesDialog source={source} paths={propsFor} onClose={() => setPropsFor(null)}
          onAttrs={writable && listing?.attrs ? (items) => { setPropsFor(null); setAttrsFor(items); } : undefined} />
      )}
      {attrsFor && listing?.attrs && (
        <AttrsDialog source={source} caps={listing.attrs} onClose={() => setAttrsFor(null)}
          // Entries from the properties dialog carry their own path (the open folder itself, say).
          targets={attrsFor.map((entry) => ({ entry, path: 'path' in entry && typeof entry.path === 'string' ? entry.path : pathOf(entry.name) }))}
          onDone={(r) => {
            setAttrsFor(null);
            report(r.failed.map((f) => `${baseName(f.path)}: ${f.message}`),
              t('sftp.attrsDone', { count: r.changed }) + (r.links_skipped ? t('sftp.attrsLinks', { count: r.links_skipped }) : ''));
            refresh();
          }} />
      )}
    </aside>
  );
}

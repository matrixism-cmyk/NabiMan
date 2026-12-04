import React, { forwardRef, useImperativeHandle } from 'react';
import ConsoleArea from '../ConsoleArea';
import { useConsoleActions } from '../useConsoleActions';
import type { VmConsole } from '../vncApi';
import type { Selection } from '../workspaceState';

/** What the rail's right-click menu asks of a VM console. */
export interface ConsoleViewsHandle {
  act: (console: VmConsole, action: string) => void | Promise<void>;
}

interface Props {
  selection: Selection;
  /** The consoles the account may open, once loaded. */
  consoles: VmConsole[] | null;
  canManage: boolean;
  select: (next: Selection) => void;
  showWork: () => void;
  refetch: () => void | Promise<void>;
}

/**
 * Everything the workspace shows for VM consoles: the console (or its form)
 * while one is selected, the access and share dialogs, and the bookkeeping of
 * kept connections and console windows, which goes on whatever is selected.
 */
const ConsoleViews = forwardRef<ConsoleViewsHandle, Props>(function ConsoleViews(
  { selection, consoles, canManage, select, showWork, refetch }, ref,
) {
  const menu = useConsoleActions({ select, showWork, selection, refetch, consoles });
  useImperativeHandle(ref, () => ({ act: menu.act }));
  return (
    <>
      {(selection.kind === 'console' || selection.kind === 'console-form') && (
        <ConsoleArea selection={selection} consoles={consoles || []} canManage={canManage}
          onSelect={select} onChanged={refetch}
          onAccess={menu.openAccess} onShare={menu.openShare} place={menu.place} />
      )}
      {menu.modals}
    </>
  );
});

export default ConsoleViews;

import { Button } from "@fluentui/react-components";
import { useLayoutEffect, useRef } from "react";
import type { RecoveryBranch } from "../workbench/anchor-recovery";
import { mountFluentSurface } from "../components/fluent/theme";
import { forestNodeLabel } from "../workbench/forest-node-label";

type RecoveryActions = {
  open(branch: RecoveryBranch): void;
  reanchor(origin: HTMLElement, branch: RecoveryBranch): void;
};

export function mountAnchorRecovery(host: HTMLElement, actions: RecoveryActions) {
  const surface = mountFluentSurface(host);
  let branches: RecoveryBranch[] = [];
  let selected: { id: string } | undefined;
  let signature = "";
  function render() {
    host.hidden = !branches.length;
    surface.render(branches.length > 0 && <RecoveryList branches={branches} selected={selected} actions={actions} />);
  }
  return {
    update(next: RecoveryBranch[]) {
      const nextSignature = JSON.stringify(next);
      if (nextSignature === signature) return;
      signature = nextSignature;
      branches = next;
      if (!branches.some(branch => branch.node.id === selected?.id)) selected = undefined;
      render();
    },
    select(id: string) {
      if (!branches.some(branch => branch.node.id === id)) return;
      selected = { id };
      render();
    },
    refresh: surface.refresh,
    dispose: surface.dispose,
  };
}

function RecoveryList({ branches, selected, actions }: {
  branches: RecoveryBranch[];
  selected?: { id: string };
  actions: RecoveryActions;
}) {
  const selectedRow = useRef<HTMLLIElement>(null);
  const disclosure = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    if (selected && disclosure.current) disclosure.current.open = true;
    selectedRow.current?.scrollIntoView({ block: "nearest" });
    selectedRow.current?.focus({ preventScroll: true });
  }, [selected]);
  return <section className="md-anchor-recovery" aria-label="Unanchored nodes">
    <details ref={disclosure}>
    <summary>Unanchored nodes</summary>
    <ul>
      {branches.map(branch => {
        const active = branch.node.id === selected?.id;
        return <li key={branch.node.id} ref={active ? selectedRow : undefined} tabIndex={active ? -1 : undefined}
          aria-current={active ? "true" : undefined}>
          <div className="md-recovery-description">
            <strong title={branch.title}>{branch.title}</strong>
            <span>{forestNodeLabel(branch.node.kind)} · {branch.anchor ? "Anchor location unavailable" : "Unanchored"}</span>
          </div>
          <div className="md-recovery-actions">
            <Button appearance="subtle" size="small" disabled={!branch.available} onClick={() => actions.open(branch)}>Open</Button>
            {branch.editable && <Button appearance="secondary" size="small"
              onClick={event => actions.reanchor(event.currentTarget, branch)}>Re-anchor</Button>}
          </div>
        </li>;
      })}
    </ul>
    </details>
  </section>;
}

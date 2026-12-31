import { Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger } from "@fluentui/react-components";
import { ChevronDown12Regular } from "@fluentui/react-icons";
import { useRef } from "react";
import { mountFluentSurface } from "./components/fluent/theme";

type View = {
  label: string;
  show(): void;
  available?(): boolean;
};

function HeaderMenu({ id, label, entries }: { id: string; label: string; entries: View[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  if (!entries.length) return null;
  return <Menu>
    <MenuTrigger disableButtonEnhancement>
      <Button ref={trigger} id={id} appearance="subtle" size="small" iconPosition="after" icon={<ChevronDown12Regular />}>
        {label}
      </Button>
    </MenuTrigger>
    <MenuPopover>
      <MenuList aria-label={label}>
        {entries.map(view => <MenuItem key={view.label} onClick={() => {
          trigger.current?.focus({ preventScroll: true });
          view.show();
        }}>{view.label}</MenuItem>)}
      </MenuList>
    </MenuPopover>
  </Menu>;
}

export function mountHeaderMenu(trigger: HTMLButtonElement, menu: HTMLElement) {
  const views: View[] = [];
  const shell = document.createElement("div");
  const id = trigger.id;
  const label = trigger.textContent ?? "";
  const surface = mountFluentSurface(shell, "app-menu");
  trigger.replaceWith(shell);
  menu.remove();

  function refresh() {
    surface.render(<HeaderMenu id={id} label={label} entries={views.filter(view => view.available?.() ?? true)} />);
  }
  return { register(view: View) { views.push(view); refresh(); }, refresh };
}

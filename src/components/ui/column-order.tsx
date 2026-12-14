"use client";

import * as React from "react";
import { usePreferenceOwner } from "../providers";

export function useColumnOrder(labels: string[]) {
  const owner = usePreferenceOwner();
  const signature = JSON.stringify(labels);
  const [saved, setSaved] = React.useState({ key: "", order: [] as number[] });
  const key = typeof window === "undefined" ? "" : JSON.stringify(["columns", owner, location.pathname, signature]);
  React.useEffect(() => {
    try {
      const values = JSON.parse(localStorage.getItem(key) ?? "null");
      if (Array.isArray(values) && values.length === labels.length && new Set(values).size === labels.length &&
          values.every(i => Number.isInteger(i) && i >= 0 && i < labels.length)) setSaved({ key, order: values });
    } catch { /* Storage may be disabled. */ }
  }, [key, labels.length]);
  const order = saved.key === key ? saved.order : labels.map((_, i) => i);
  const source = React.useRef<number | null>(null);
  function header(index: number) {
    return {
      draggable: true,
      onDragStart(event: React.DragEvent) {
        source.current = index;
        event.dataTransfer.setData("text/plain", labels[index]);
        event.dataTransfer.effectAllowed = "move";
      },
      onDragOver(event: React.DragEvent) {
        if (source.current !== null) event.preventDefault();
      },
      onDragEnd() { source.current = null; },
      onDrop(event: React.DragEvent) {
        const from = source.current;
        source.current = null;
        if (from === null || from === index) return;
        event.preventDefault();
        const next = order.filter(i => i !== from);
        next.splice(order.indexOf(index), 0, from);
        setSaved({ key, order: next });
        try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep session order. */ }
      },
    };
  }
  return { order, header };
}

type ElementProps = { children?: React.ReactNode; colSpan?: number };
export function orderRows(children: React.ReactNode, layout: ReturnType<typeof useColumnOrder>, inHeader = false): React.ReactNode {
  return React.Children.map(children, child => {
    if (!React.isValidElement<ElementProps>(child)) return child;
    if (child.type === "tr") {
      const cells = React.Children.toArray(child.props.children);
      if (cells.length !== layout.order.length || cells.some(cell => React.isValidElement<ElementProps>(cell) && cell.props.colSpan)) return child;
      return React.cloneElement(child, {}, layout.order.map(i => {
        const cell = cells[i];
        if (!React.isValidElement<React.HTMLAttributes<HTMLElement>>(cell)) return cell;
        return inHeader
          ? React.cloneElement(cell, layout.header(i)) : cell;
      }));
    }
    if (child.type === React.Fragment || ["thead","tbody","tfoot"].includes(String(child.type)))
      return React.cloneElement(child, {}, orderRows(child.props.children, layout, inHeader || child.type === "thead"));
    return child;
  });
}

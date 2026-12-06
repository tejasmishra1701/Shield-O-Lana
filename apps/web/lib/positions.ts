"use client";
import type { Asset, Side } from "@shield/sdk";

export type ManualPosition = {
  id: string;
  asset: Asset;
  side: Side;
  entry: number;
  leverage: number;
  margin: number;
  liq: number;
  createdAt: number;
};

const KEY = "shield.positions.v1";

export function loadPositions(): ManualPosition[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]").map((p: ManualPosition) => ({ ...p, asset: p.asset ?? "SOL" }));
  } catch {
    return [];
  }
}

export function savePositions(p: ManualPosition[]) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

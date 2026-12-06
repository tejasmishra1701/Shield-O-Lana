"use client";
import type { Side } from "@shield/sdk";

export type ManualPosition = {
  id: string;
  asset: "SOL";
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
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function savePositions(p: ManualPosition[]) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

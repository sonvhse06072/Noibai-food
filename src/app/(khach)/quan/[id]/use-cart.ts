"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  addToCart,
  cartStorageKey,
  emptyCart,
  loadCartForMode,
  saveCart,
  type AddResult,
  type Cart,
  type CartItem,
  type CartSaleMode,
} from "@/lib/khach/cart";

/**
 * Kho giỏ dùng chung cho các component client trên trang quán. Nguồn thật là
 * localStorage (`cart:<shopId>`), lưu kèm kiểu bán của quán; snapshot được cache
 * để useSyncExternalStore nhận cùng một object khi không có thay đổi. Giỏ lưu
 * với kiểu bán khác (quán vừa đổi kiểu bán) bị xóa và `cleared` = true để trang
 * hiện thông báo.
 */

interface CartState {
  cart: Cart;
  cleared: boolean;
  mode: CartSaleMode;
}

const SERVER_STATE: CartState = { cart: emptyCart(), cleared: false, mode: "COMBO" };
const snapshots = new Map<string, CartState>();
const listeners = new Map<string, Set<() => void>>();

function notify(shopId: string) {
  for (const fn of listeners.get(shopId) ?? []) fn();
}

function getState(shopId: string, mode: CartSaleMode): CartState {
  let state = snapshots.get(shopId);
  if (!state || state.mode !== mode) {
    state = { ...loadCartForMode(shopId, mode), mode };
    snapshots.set(shopId, state);
  }
  return state;
}

function writeCart(shopId: string, mode: CartSaleMode, cart: Cart) {
  snapshots.set(shopId, { cart, cleared: false, mode });
  saveCart(shopId, cart, undefined, mode);
  notify(shopId);
}

function subscribe(shopId: string, fn: () => void) {
  let set = listeners.get(shopId);
  if (!set) {
    set = new Set();
    listeners.set(shopId, set);
  }
  set.add(fn);
  // Tab khác sửa giỏ của cùng quán: đọc lại.
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === cartStorageKey(shopId)) {
      snapshots.delete(shopId);
      fn();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    set.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCart(shopId: string, mode: CartSaleMode) {
  const state = useSyncExternalStore(
    useCallback((fn: () => void) => subscribe(shopId, fn), [shopId]),
    () => getState(shopId, mode),
    () => SERVER_STATE,
  );
  const update = useCallback(
    (fn: (current: Cart) => Cart) => writeCart(shopId, mode, fn(getState(shopId, mode).cart)),
    [shopId, mode],
  );
  const add = useCallback(
    (item: CartItem, quantity: number): AddResult => {
      const result = addToCart(getState(shopId, mode).cart, item, quantity);
      if (result.ok) writeCart(shopId, mode, result.cart);
      return result;
    },
    [shopId, mode],
  );
  return { cart: state.cart, cleared: state.cleared, update, add };
}

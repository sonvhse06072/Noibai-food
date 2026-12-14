"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  addToCart,
  cartStorageKey,
  emptyCart,
  loadCart,
  saveCart,
  type AddResult,
  type Cart,
  type CartItem,
} from "@/lib/khach/cart";

/**
 * Kho giỏ dùng chung cho các component client trên trang quán. Nguồn thật là
 * localStorage (`cart:<shopId>`); snapshot được cache để useSyncExternalStore
 * nhận cùng một object khi không có thay đổi.
 */

const EMPTY = emptyCart();
const snapshots = new Map<string, Cart>();
const listeners = new Map<string, Set<() => void>>();

function notify(shopId: string) {
  for (const fn of listeners.get(shopId) ?? []) fn();
}

function getCart(shopId: string): Cart {
  let cart = snapshots.get(shopId);
  if (!cart) {
    cart = loadCart(shopId);
    snapshots.set(shopId, cart);
  }
  return cart;
}

function writeCart(shopId: string, cart: Cart) {
  snapshots.set(shopId, cart);
  saveCart(shopId, cart);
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

export function useCart(shopId: string) {
  const cart = useSyncExternalStore(
    useCallback((fn: () => void) => subscribe(shopId, fn), [shopId]),
    () => getCart(shopId),
    () => EMPTY,
  );
  const update = useCallback(
    (fn: (current: Cart) => Cart) => writeCart(shopId, fn(getCart(shopId))),
    [shopId],
  );
  const add = useCallback(
    (item: CartItem, quantity: number): AddResult => {
      const result = addToCart(getCart(shopId), item, quantity);
      if (result.ok) writeCart(shopId, result.cart);
      return result;
    },
    [shopId],
  );
  return { cart, update, add };
}

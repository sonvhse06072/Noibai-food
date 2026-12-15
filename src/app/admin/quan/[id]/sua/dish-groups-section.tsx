"use client";

import { useActionState, useState } from "react";
import {
  DISH_GROUP_LIMIT_MAX,
  DISH_GROUP_LIMIT_MIN,
  DISH_GROUP_NAME_MAX,
  NO_GROUP_LABEL,
} from "@/lib/admin/dish-group-rules";
import { formatPriceVnd } from "@/lib/quan/format";
import {
  createDishGroupAction,
  deleteDishGroupAction,
  renameDishGroupAction,
  saveTierLimitAction,
  type DeleteDishGroupState,
  type DishGroupFormState,
  type TierLimitFormState,
} from "./dish-group-actions";

const inputClass =
  "block min-h-[44px] w-full min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200";

export interface DishGroupItem {
  id: string;
  name: string;
  dishCount: number;
}

export interface TierLimitItem {
  priceTierId: string;
  priceVnd: number;
  maxTotal: number | null;
  groupMax: Record<string, number>;
}

function Alerts({ error, success }: { error: string | null; success: string | null }) {
  return (
    <>
      {error ? (
        <div
          role="alert"
          className="break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {error}
        </div>
      ) : null}
      {success ? (
        <div
          role="status"
          className="break-words rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800"
        >
          {success}
        </div>
      ) : null}
    </>
  );
}

function emptyGroupState(name = ""): DishGroupFormState {
  return { version: 0, error: null, success: null, fieldErrors: {}, name };
}

function CreateGroupForm({ shopId }: { shopId: string }) {
  const [state, formAction, pending] = useActionState(createDishGroupAction, emptyGroupState());
  return (
    <form action={formAction} className="space-y-2" noValidate aria-label="Thêm nhóm món">
      <input type="hidden" name="shopId" value={shopId} />
      <Alerts error={state.error} success={state.success} />
      <label htmlFor="new-dish-group" className="text-sm font-medium text-stone-700">
        Tên nhóm mới
      </label>
      <div key={state.version} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <input
          id="new-dish-group"
          name="name"
          type="text"
          maxLength={DISH_GROUP_NAME_MAX}
          defaultValue={state.name}
          placeholder="Ví dụ: Mặn"
          aria-invalid={state.fieldErrors.name ? true : undefined}
          className={inputClass}
        />
        <button
          type="submit"
          disabled={pending}
          className="min-h-[44px] rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60"
        >
          {pending ? "Đang thêm…" : "Thêm nhóm"}
        </button>
      </div>
      {state.fieldErrors.name ? <p className="text-sm text-red-700">{state.fieldErrors.name}</p> : null}
    </form>
  );
}

function DeleteGroupButton({ shopId, group }: { shopId: string; group: DishGroupItem }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState<DeleteDishGroupState, FormData>(
    deleteDishGroupAction,
    { error: null },
  );

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-label={`Xóa nhóm ${group.name}`}
        className="min-h-[44px] w-full rounded-lg border border-red-300 bg-red-50 px-3 text-sm font-semibold text-red-800 hover:bg-red-100"
      >
        Xóa
      </button>
    );
  }

  return (
    <form
      action={formAction}
      role="alertdialog"
      aria-label={`Xác nhận xóa nhóm ${group.name}`}
      className="col-span-2 space-y-2 rounded-lg border border-red-200 bg-red-50 p-3"
    >
      <input type="hidden" name="shopId" value={shopId} />
      <input type="hidden" name="groupId" value={group.id} />
      <p className="break-words text-sm text-red-800">
        Xóa nhóm &quot;{group.name}&quot;?{" "}
        {group.dishCount > 0 ? `${group.dishCount} món của nhóm sẽ về "${NO_GROUP_LABEL}". ` : ""}
        Giới hạn của nhóm ở mọi mức giá cũng bị xóa.
      </p>
      {state.error ? (
        <p role="alert" className="text-sm text-red-700">
          {state.error}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={pending}
          className="min-h-[44px] rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-100"
        >
          Không xóa
        </button>
        <button
          type="submit"
          disabled={pending}
          aria-label={`Xác nhận xóa nhóm ${group.name}`}
          className="min-h-[44px] rounded-lg bg-red-700 px-3 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
        >
          {pending ? "Đang xóa…" : "Xác nhận xóa"}
        </button>
      </div>
    </form>
  );
}

function GroupRow({ shopId, group }: { shopId: string; group: DishGroupItem }) {
  const [state, formAction, pending] = useActionState(renameDishGroupAction, emptyGroupState(group.name));
  const formId = `rename-group-${group.id}`;
  const inputId = `group-name-${group.id}`;
  return (
    <div className="space-y-2">
      <form id={formId} action={formAction} className="space-y-2" noValidate aria-label={`Sửa nhóm ${group.name}`}>
        <input type="hidden" name="shopId" value={shopId} />
        <input type="hidden" name="groupId" value={group.id} />
        <Alerts error={state.error} success={state.success} />
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <label htmlFor={inputId} className="text-sm font-medium text-stone-700">
            Tên nhóm {group.name}
          </label>
          <span className="text-xs text-stone-500">{group.dishCount} món</span>
        </div>
        <input
          key={state.version}
          id={inputId}
          name="name"
          type="text"
          maxLength={DISH_GROUP_NAME_MAX}
          defaultValue={state.name}
          aria-invalid={state.fieldErrors.name ? true : undefined}
          className={inputClass}
        />
        {state.fieldErrors.name ? <p className="text-sm text-red-700">{state.fieldErrors.name}</p> : null}
      </form>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="submit"
          form={formId}
          disabled={pending}
          aria-label={`Lưu tên nhóm ${group.name}`}
          className="min-h-[44px] w-full rounded-lg border border-amber-600 bg-white px-3 text-sm font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-60"
        >
          {pending ? "Đang lưu…" : "Lưu tên"}
        </button>
        <DeleteGroupButton shopId={shopId} group={group} />
      </div>
    </div>
  );
}

function TierLimitForm({
  shopId,
  tier,
  groups,
}: {
  shopId: string;
  tier: TierLimitItem;
  groups: DishGroupItem[];
}) {
  const label = formatPriceVnd(tier.priceVnd);
  const initial: TierLimitFormState = {
    version: 0,
    error: null,
    success: null,
    fieldErrors: {},
    maxTotal: tier.maxTotal === null ? "" : String(tier.maxTotal),
    groupMax: Object.fromEntries(
      groups.map((g) => [g.id, tier.groupMax[g.id] === undefined ? "" : String(tier.groupMax[g.id])]),
    ),
  };
  const [state, formAction, pending] = useActionState(saveTierLimitAction, initial);

  return (
    <form
      action={formAction}
      className="space-y-3"
      noValidate
      aria-label={`Giới hạn mức ${label}`}
      data-tier-limit={tier.priceTierId}
    >
      <input type="hidden" name="shopId" value={shopId} />
      <input type="hidden" name="priceTierId" value={tier.priceTierId} />
      <h3 className="text-base font-bold text-stone-900">Mức {label}</h3>
      <Alerts error={state.error} success={state.success} />
      <div key={state.version} className="grid grid-cols-2 gap-2">
        {groups.map((g) => {
          const id = `limit-${tier.priceTierId}-${g.id}`;
          const err = state.fieldErrors[`group:${g.id}`];
          return (
            <div key={g.id} className="min-w-0">
              <label htmlFor={id} className="block break-words text-sm font-medium text-stone-700">
                <span className="sr-only">Mức {label}: </span>
                {g.name} tối đa
              </label>
              <input
                id={id}
                name={`group:${g.id}`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={3}
                defaultValue={state.groupMax[g.id] ?? ""}
                placeholder="Không giới hạn"
                aria-invalid={err ? true : undefined}
                className={`${inputClass} mt-1`}
              />
              {err ? <p className="mt-1 text-sm text-red-700">{err}</p> : null}
            </div>
          );
        })}
        <div className="min-w-0">
          <label
            htmlFor={`limit-${tier.priceTierId}-total`}
            className="block text-sm font-medium text-stone-700"
          >
            <span className="sr-only">Mức {label}: </span>
            Tổng tối đa
          </label>
          <input
            id={`limit-${tier.priceTierId}-total`}
            name="maxTotal"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            defaultValue={state.maxTotal}
            placeholder="Không giới hạn"
            aria-invalid={state.fieldErrors.maxTotal ? true : undefined}
            className={`${inputClass} mt-1`}
          />
          {state.fieldErrors.maxTotal ? (
            <p className="mt-1 text-sm text-red-700">{state.fieldErrors.maxTotal}</p>
          ) : null}
        </div>
      </div>
      <button
        type="submit"
        disabled={pending}
        aria-label={`Lưu giới hạn mức ${label}`}
        className="min-h-[44px] w-full rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 active:bg-amber-900 disabled:opacity-60"
      >
        {pending ? "Đang lưu…" : "Lưu giới hạn"}
      </button>
    </form>
  );
}

export function DishGroupsSection({
  shopId,
  groups,
  tiers,
}: {
  shopId: string;
  groups: DishGroupItem[];
  tiers: TierLimitItem[];
}) {
  // Đổi danh sách nhóm thì form giới hạn nạp lại theo nhóm mới.
  const groupsKey = groups.map((g) => g.id).join(",");
  return (
    <div className="space-y-6" data-testid="dish-groups-section">
      <section className="space-y-3" aria-labelledby="dish-groups-heading">
        <div>
          <h2 id="dish-groups-heading" className="text-base font-bold text-stone-900">
            Nhóm món
          </h2>
          <p className="mt-1 text-sm text-stone-600">
            Quán gắn nhóm cho từng món. Món không có nhóm là &quot;{NO_GROUP_LABEL}&quot; (không bị
            giới hạn). Xóa nhóm thì món của nhóm về &quot;{NO_GROUP_LABEL}&quot;.
          </p>
        </div>
        {groups.length === 0 ? (
          <p className="text-sm text-stone-600">Chưa có nhóm nào.</p>
        ) : (
          <ul aria-label="Nhóm món của quán" className="space-y-3">
            {groups.map((g) => (
              <li key={g.id} className="rounded-xl border border-stone-200 p-3">
                <GroupRow shopId={shopId} group={g} />
              </li>
            ))}
          </ul>
        )}
        <CreateGroupForm shopId={shopId} />
      </section>

      <section className="space-y-3" aria-labelledby="tier-limits-heading">
        <div>
          <h2 id="tier-limits-heading" className="text-base font-bold text-stone-900">
            Giới hạn theo mức giá
          </h2>
          <p className="mt-1 text-sm text-stone-600">
            Số món tối đa khách chọn được ở mỗi nhóm, và tổng số món tối đa (không bắt buộc), cho
            từng mức giá quán đang chọn. Mỗi ô từ {DISH_GROUP_LIMIT_MIN} đến {DISH_GROUP_LIMIT_MAX};
            để trống là không giới hạn. Quán bỏ chọn rồi chọn lại mức giá vẫn giữ giới hạn.
          </p>
        </div>
        {tiers.length === 0 ? (
          <p className="text-sm text-stone-600">Quán chưa chọn mức giá nào.</p>
        ) : (
          <ul aria-label="Giới hạn theo mức giá" className="space-y-3">
            {tiers.map((t) => (
              <li key={t.priceTierId} className="rounded-xl border border-stone-200 p-3">
                <TierLimitForm
                  key={groupsKey}
                  shopId={shopId}
                  tier={t}
                  groups={groups}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

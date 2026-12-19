'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  formatBdt,
  ORDER_CONFIG,
  PAYMENT_METHODS,
  SHIPPING_METHODS,
  type PaymentMethodId,
  type ShippingMethodId,
} from '@/lib/orders/config';
import { formatBdPhoneE164 } from '@/lib/phone';
import type { OrderStatus, SerializedOrder } from '@/lib/orders/types';

type OrdersApiResponse = {
  orders: SerializedOrder[];
  totalCount: number;
  page: number;
  totalPages: number;
  counts: Record<string, number>;
};

const STATUS_TABS: { key: '' | OrderStatus; label: string }[] = [
  { key: 'PENDING', label: 'Pending' },
  { key: 'NO_ANSWER', label: 'No answer' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: '', label: 'All' },
];

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-BD', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusClass(status: string): string {
  switch (status) {
    case 'CONFIRMED':
      return 'adm-badge adm-badge-green';
    case 'PENDING':
      return 'adm-badge adm-badge-amber';
    case 'NO_ANSWER':
      return 'adm-badge adm-badge-orange';
    case 'CONFIRMING':
      return 'adm-badge adm-badge-blue';
    case 'CANCELLED':
      return 'adm-badge adm-badge-gray';
    default:
      return 'adm-badge';
  }
}

function syncClass(status: string): string {
  if (status === 'SYNCED' || status === 'SENT') return 'adm-badge adm-badge-green';
  if (status === 'FAILED') return 'adm-badge adm-badge-red';
  return 'adm-badge adm-badge-muted';
}

export function AdminOrdersDashboard({ adminUsername }: { adminUsername: string }) {
  const router = useRouter();
  const [statusTab, setStatusTab] = useState<'' | OrderStatus>('PENDING');
  const [query, setQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [orders, setOrders] = useState<SerializedOrder[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<SerializedOrder | null>(null);
  const [shopifyAdminUrl, setShopifyAdminUrl] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(
    null,
  );

  // Confirm modal
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  // Cancel modal/inline
  const [showCancelBox, setShowCancelBox] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  // Call log
  const [callNote, setCallNote] = useState('');
  // Edit mode
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<{
    firstName: string;
    lastName: string;
    email: string;
    address: string;
    city: string;
    postalCode: string;
    note: string;
    shippingMethodId: ShippingMethodId;
    paymentMethod: PaymentMethodId;
    items: { variantId: string; quantity: number }[];
  } | null>(null);

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setListError('');
    try {
      const sp = new URLSearchParams({ page: String(page) });
      if (statusTab) sp.set('status', statusTab);
      if (query.trim()) sp.set('q', query.trim());
      if (fromDate) sp.set('from', fromDate);
      if (toDate) sp.set('to', toDate);

      const res = await fetch(`/api/admin/orders?${sp.toString()}`, { cache: 'no-store' });
      if (res.status === 401) {
        router.replace('/admin/login');
        return;
      }
      const data = (await res.json()) as OrdersApiResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not load orders.');
      setOrders(data.orders || []);
      setCounts(data.counts || {});
      setTotalPages(data.totalPages || 1);
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Failed to load orders.');
    } finally {
      setLoading(false);
    }
  }, [page, statusTab, query, fromDate, toDate, router]);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  const openOrder = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setActionMsg(null);
      setShowCancelBox(false);
      setShowConfirmModal(false);
      setEditing(false);
      setCallNote('');
      setDetailLoading(true);
      try {
        const res = await fetch(`/api/admin/orders/${encodeURIComponent(id)}`, {
          cache: 'no-store',
        });
        if (res.status === 401) {
          router.replace('/admin/login');
          return;
        }
        const data = (await res.json()) as {
          order?: SerializedOrder;
          shopifyAdminUrl?: string | null;
          error?: string;
        };
        if (!res.ok || !data.order) throw new Error(data.error || 'Order not found.');
        setSelectedOrder(data.order);
        setShopifyAdminUrl(data.shopifyAdminUrl || null);
      } catch (err) {
        setActionMsg({
          type: 'err',
          text: err instanceof Error ? err.message : 'Failed to load order.',
        });
      } finally {
        setDetailLoading(false);
      }
    },
    [router],
  );

  function startEdit() {
    if (!selectedOrder) return;
    setEditForm({
      firstName: selectedOrder.firstName,
      lastName: selectedOrder.lastName,
      email: selectedOrder.email || '',
      address: selectedOrder.address,
      city: selectedOrder.city,
      postalCode: selectedOrder.postalCode || '',
      note: selectedOrder.note || '',
      shippingMethodId: selectedOrder.shippingMethodId,
      paymentMethod: selectedOrder.paymentMethod,
      items: selectedOrder.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
    });
    setEditing(true);
    setActionMsg(null);
  }

  async function saveEdit() {
    if (!selectedOrder || !editForm || actionBusy) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(selectedOrder.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editForm),
      });
      const data = (await res.json()) as { order?: SerializedOrder; error?: string };
      if (!res.ok || !data.order) {
        setActionMsg({ type: 'err', text: data.error || 'Could not save changes.' });
        return;
      }
      setSelectedOrder(data.order);
      setEditing(false);
      setActionMsg({ type: 'ok', text: 'Order updated and totals recalculated on server.' });
      void fetchOrders();
    } catch {
      setActionMsg({ type: 'err', text: 'Network error while saving changes.' });
    } finally {
      setActionBusy(false);
    }
  }

  async function logCall(outcome: 'NO_ANSWER' | 'SPOKE') {
    if (!selectedOrder || actionBusy) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(selectedOrder.id)}/call-log`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ outcome, note: callNote.trim() }),
        },
      );
      const data = (await res.json()) as { order?: SerializedOrder; error?: string };
      if (!res.ok || !data.order) {
        setActionMsg({ type: 'err', text: data.error || 'Failed to log call.' });
        return;
      }
      setSelectedOrder(data.order);
      setCallNote('');
      setActionMsg({
        type: 'ok',
        text: outcome === 'NO_ANSWER' ? 'Logged no answer.' : 'Call outcome saved.',
      });
      void fetchOrders();
    } catch {
      setActionMsg({ type: 'err', text: 'Network error while logging call.' });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleConfirmOrder() {
    if (!selectedOrder || actionBusy) return;
    setActionBusy(true);
    setActionMsg(null);
    setShowConfirmModal(false);
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(selectedOrder.id)}/confirm`,
        { method: 'POST' },
      );
      const data = (await res.json()) as {
        order?: SerializedOrder;
        ok?: boolean;
        error?: string;
        metaWarning?: string;
      };
      if (data.order) setSelectedOrder(data.order);

      if (res.status === 409) {
        setActionMsg({ type: 'warn', text: data.error || 'This order was already processed.' });
        void fetchOrders();
        return;
      }
      if (!res.ok || !data.ok) {
        setActionMsg({ type: 'err', text: data.error || 'Could not confirm order.' });
        void fetchOrders();
        return;
      }
      if (data.metaWarning) {
        setActionMsg({ type: 'warn', text: data.metaWarning });
      } else {
        setActionMsg({
          type: 'ok',
          text: `Confirmed! Shopify order ${data.order?.shopifyOrderName || ''} created & Meta CAPI Purchase sent.`,
        });
      }
      void fetchOrders();
      // Refresh detail to get shopifyAdminUrl
      void openOrder(selectedOrder.id);
    } catch {
      setActionMsg({ type: 'err', text: 'Network error confirming order. Refresh before retrying.' });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCancelOrder() {
    if (!selectedOrder || actionBusy) return;
    if (!cancelReason.trim()) {
      setActionMsg({ type: 'err', text: 'Please enter a cancel reason.' });
      return;
    }
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(selectedOrder.id)}/cancel`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: cancelReason.trim() }),
        },
      );
      const data = (await res.json()) as { order?: SerializedOrder; error?: string };
      if (!res.ok || !data.order) {
        setActionMsg({ type: 'err', text: data.error || 'Could not cancel order.' });
        return;
      }
      setSelectedOrder(data.order);
      setShowCancelBox(false);
      setCancelReason('');
      setActionMsg({ type: 'ok', text: 'Order cancelled. Nothing sent to Shopify or Meta.' });
      void fetchOrders();
    } catch {
      setActionMsg({ type: 'err', text: 'Network error while cancelling order.' });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRetrySync() {
    if (!selectedOrder || actionBusy) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(selectedOrder.id)}/retry-sync`,
        { method: 'POST' },
      );
      const data = (await res.json()) as {
        order?: SerializedOrder;
        ok?: boolean;
        error?: string;
      };
      if (data.order) setSelectedOrder(data.order);
      if (!res.ok || !data.ok) {
        setActionMsg({ type: 'err', text: data.error || 'Retry failed.' });
      } else {
        setActionMsg({ type: 'ok', text: 'Sync completed successfully!' });
      }
      void fetchOrders();
    } catch {
      setActionMsg({ type: 'err', text: 'Network error during retry.' });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/admin/logout', { method: 'POST' });
    router.replace('/admin/login');
    router.refresh();
  }

  const canModify =
    selectedOrder && ['PENDING', 'NO_ANSWER'].includes(selectedOrder.status);
  const canRetry =
    selectedOrder &&
    selectedOrder.status === 'CONFIRMED' &&
    (selectedOrder.shopifySyncStatus === 'FAILED' || selectedOrder.metaSyncStatus === 'FAILED');

  return (
    <div className="adm-shell">
      <header className="adm-topbar">
        <div className="adm-topbar-left">
          <img src="/brand/sports-dive-black.png" alt="Sports Dive" className="adm-logo" />
          <span className="adm-topbar-title">Phone-Verified Orders</span>
        </div>
        <div className="adm-topbar-right">
          <span className="adm-muted">{adminUsername}</span>
          <button type="button" className="adm-btn" onClick={() => void fetchOrders()}>
            Refresh
          </button>
          <button type="button" className="adm-btn" onClick={handleLogout}>
            Sign out
          </button>
        </div>
      </header>

      <div className="adm-content">
        <div className="adm-tabs">
          {STATUS_TABS.map((tab) => {
            const countKey = tab.key || 'ALL';
            const active = statusTab === tab.key;
            return (
              <button
                key={tab.label}
                type="button"
                className={`adm-tab ${active ? 'is-active' : ''}`}
                onClick={() => {
                  setStatusTab(tab.key);
                  setPage(1);
                }}
              >
                {tab.label}
                <span className="adm-tab-count">{counts[countKey] ?? 0}</span>
              </button>
            );
          })}
        </div>

        <form
          className="adm-filters"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            void fetchOrders();
          }}
        >
          <input
            type="search"
            placeholder="Search phone, name, city, or #order…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
          />
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
          />
          <button type="submit" className="adm-btn adm-btn-primary">
            Filter
          </button>
          {(query || fromDate || toDate) && (
            <button
              type="button"
              className="adm-btn"
              onClick={() => {
                setQuery('');
                setFromDate('');
                setToDate('');
                setPage(1);
              }}
            >
              Clear
            </button>
          )}
        </form>

        {listError && <div className="adm-alert adm-alert-error">{listError}</div>}

        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Time</th>
                <th>Customer</th>
                <th>Phone</th>
                <th>City</th>
                <th>Total</th>
                <th>Status</th>
                <th>Calls</th>
                <th>Sync</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10} className="adm-table-empty">
                    Loading orders…
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={10} className="adm-table-empty">
                    No orders found.
                  </td>
                </tr>
              ) : (
                orders.map((o) => {
                  const exhausted =
                    o.syncAttempts >= ORDER_CONFIG.maxSyncAttempts &&
                    (o.shopifySyncStatus === 'FAILED' || o.metaSyncStatus === 'FAILED');
                  return (
                    <tr
                      key={o.id}
                      className={o.possibleDuplicate ? 'is-duplicate' : ''}
                      onClick={() => void openOrder(o.id)}
                    >
                      <td>
                        <strong>#{o.orderNumber}</strong>
                        {o.possibleDuplicate && (
                          <span className="adm-badge adm-badge-red" title="Duplicate pending phone">
                            DUP
                          </span>
                        )}
                      </td>
                      <td className="adm-nowrap">{formatDateTime(o.createdAt)}</td>
                      <td>
                        <div>{o.customerName}</div>
                        <small className="adm-muted">
                          {o.items.reduce((s, i) => s + i.quantity, 0)} item(s) · {o.paymentMethod}
                        </small>
                      </td>
                      <td onClick={(e) => e.stopPropagation()} className="adm-nowrap">
                        <a
                          href={`tel:${formatBdPhoneE164(o.phoneNormalized)}`}
                          className="adm-phone-link"
                        >
                          {o.phoneRaw}
                        </a>
                      </td>
                      <td>{o.city}</td>
                      <td className="adm-nowrap">
                        <strong>{formatBdt(o.total)}</strong>
                      </td>
                      <td>
                        <span className={statusClass(o.status)}>{o.status}</span>
                      </td>
                      <td>{o.callAttempts}</td>
                      <td>
                        <div className="adm-sync-stack">
                          <span className={syncClass(o.shopifySyncStatus)}>
                            Shop: {o.shopifySyncStatus}
                          </span>
                          <span className={syncClass(o.metaSyncStatus)}>
                            Meta: {o.metaSyncStatus}
                          </span>
                          {exhausted && (
                            <span className="adm-badge adm-badge-red">MAX RETRIES</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="adm-btn adm-btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openOrder(o.id);
                          }}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="adm-pagination">
            <button
              type="button"
              className="adm-btn"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              ← Prev
            </button>
            <span>
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              className="adm-btn"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next →
            </button>
          </div>
        )}
      </div>

      {selectedId && (
        <div
          className="adm-drawer-backdrop"
          onClick={() => {
            if (!actionBusy) {
              setSelectedId(null);
              setSelectedOrder(null);
            }
          }}
        >
          <aside
            className="adm-drawer"
            onClick={(e) => e.stopPropagation()}
            aria-label="Order details"
          >
            <div className="adm-drawer-head">
              <div>
                <h2>
                  {selectedOrder ? `Order #${selectedOrder.orderNumber}` : 'Order details'}
                </h2>
                {selectedOrder && (
                  <span className={statusClass(selectedOrder.status)}>
                    {selectedOrder.status}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="adm-btn"
                onClick={() => {
                  setSelectedId(null);
                  setSelectedOrder(null);
                }}
                disabled={actionBusy}
              >
                Close ✕
              </button>
            </div>

            {detailLoading || !selectedOrder ? (
              <div className="adm-drawer-body">
                <p>Loading…</p>
              </div>
            ) : (
              <div className="adm-drawer-body">
                {actionMsg && (
                  <div
                    role="alert"
                    className={`adm-alert ${
                      actionMsg.type === 'ok'
                        ? 'adm-alert-ok'
                        : actionMsg.type === 'warn'
                          ? 'adm-alert-warn'
                          : 'adm-alert-error'
                    }`}
                  >
                    {actionMsg.text}
                  </div>
                )}

                {selectedOrder.possibleDuplicate && (
                  <div className="adm-alert adm-alert-warn">
                    Possible duplicate: same phone has pending order(s){' '}
                    {selectedOrder.duplicateOfOrderNumbers.map((n) => `#${n}`).join(', ')}.
                  </div>
                )}

                {/* Primary Actions */}
                <div className="adm-actions-bar">
                  <a
                    href={`tel:${formatBdPhoneE164(selectedOrder.phoneNormalized)}`}
                    className="adm-btn adm-btn-call"
                  >
                    📞 Call {selectedOrder.phoneRaw}
                  </a>
                  {canModify && (
                    <>
                      <button
                        type="button"
                        className="adm-btn adm-btn-confirm"
                        disabled={actionBusy}
                        onClick={() => setShowConfirmModal(true)}
                      >
                        ✓ Confirm Order
                      </button>
                      <button
                        type="button"
                        className="adm-btn adm-btn-danger"
                        disabled={actionBusy}
                        onClick={() => setShowCancelBox((v) => !v)}
                      >
                        Cancel
                      </button>
                    </>
                  )}
                  {canRetry && (
                    <button
                      type="button"
                      className="adm-btn adm-btn-primary"
                      disabled={actionBusy}
                      onClick={() => void handleRetrySync()}
                    >
                      ↻ Retry Sync
                    </button>
                  )}
                </div>

                {showCancelBox && canModify && (
                  <div className="adm-inline-box">
                    <label>
                      Cancel reason
                      <input
                        type="text"
                        placeholder="Fake order / customer declined / unreachable"
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                      />
                    </label>
                    <div className="adm-inline-actions">
                      <button
                        type="button"
                        className="adm-btn adm-btn-danger"
                        disabled={actionBusy}
                        onClick={() => void handleCancelOrder()}
                      >
                        Confirm Cancel
                      </button>
                      <button
                        type="button"
                        className="adm-btn"
                        onClick={() => setShowCancelBox(false)}
                      >
                        Keep
                      </button>
                    </div>
                  </div>
                )}

                {selectedOrder.status === 'CANCELLED' && selectedOrder.cancelReason && (
                  <div className="adm-detail-card">
                    <h3>Cancellation reason</h3>
                    <p>{selectedOrder.cancelReason}</p>
                  </div>
                )}

                {/* Customer & Shipping */}
                <div className="adm-detail-card">
                  <div className="adm-card-head">
                    <h3>Customer &amp; Delivery</h3>
                    {canModify && !editing && (
                      <button type="button" className="adm-btn adm-btn-sm" onClick={startEdit}>
                        Edit
                      </button>
                    )}
                  </div>

                  {editing && editForm ? (
                    <div className="adm-edit-grid">
                      <label>
                        First name
                        <input
                          value={editForm.firstName}
                          onChange={(e) =>
                            setEditForm({ ...editForm, firstName: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        Last name
                        <input
                          value={editForm.lastName}
                          onChange={(e) =>
                            setEditForm({ ...editForm, lastName: e.target.value })
                          }
                        />
                      </label>
                      <label className="adm-span-2">
                        Email
                        <input
                          type="email"
                          value={editForm.email}
                          onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                        />
                      </label>
                      <label className="adm-span-2">
                        Address
                        <input
                          value={editForm.address}
                          onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                        />
                      </label>
                      <label>
                        City
                        <input
                          value={editForm.city}
                          onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                        />
                      </label>
                      <label>
                        Postal code
                        <input
                          value={editForm.postalCode}
                          onChange={(e) =>
                            setEditForm({ ...editForm, postalCode: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        Shipping zone
                        <select
                          value={editForm.shippingMethodId}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              shippingMethodId: e.target.value as ShippingMethodId,
                            })
                          }
                        >
                          {SHIPPING_METHODS.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label} ({m.fee === 0 ? 'FREE' : formatBdt(m.fee)})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Payment
                        <select
                          value={editForm.paymentMethod}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              paymentMethod: e.target.value as PaymentMethodId,
                            })
                          }
                        >
                          {PAYMENT_METHODS.map((pm) => (
                            <option key={pm.id} value={pm.id}>
                              {pm.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="adm-span-2">
                        Note
                        <input
                          value={editForm.note}
                          onChange={(e) => setEditForm({ ...editForm, note: e.target.value })}
                        />
                      </label>
                      <div className="adm-span-2">
                        <strong>Item quantities</strong>
                        {selectedOrder.items.map((item, idx) => (
                          <div className="adm-edit-item" key={item.variantId}>
                            <span>
                              {item.title}
                              {item.variantTitle ? ` (${item.variantTitle})` : ''}
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={99}
                              value={editForm.items[idx]?.quantity ?? item.quantity}
                              onChange={(e) => {
                                const qty = Math.max(
                                  1,
                                  Math.min(99, Number.parseInt(e.target.value || '1', 10) || 1),
                                );
                                const next = [...editForm.items];
                                next[idx] = { variantId: item.variantId, quantity: qty };
                                setEditForm({ ...editForm, items: next });
                              }}
                            />
                          </div>
                        ))}
                      </div>
                      <div className="adm-span-2 adm-inline-actions">
                        <button
                          type="button"
                          className="adm-btn adm-btn-primary"
                          disabled={actionBusy}
                          onClick={() => void saveEdit()}
                        >
                          Save changes
                        </button>
                        <button
                          type="button"
                          className="adm-btn"
                          onClick={() => setEditing(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <dl className="adm-dl">
                      <div>
                        <dt>Name</dt>
                        <dd>{selectedOrder.customerName}</dd>
                      </div>
                      <div>
                        <dt>Phone</dt>
                        <dd>
                          {selectedOrder.phoneRaw}{' '}
                          <small className="adm-muted">({selectedOrder.phoneNormalized})</small>
                        </dd>
                      </div>
                      {selectedOrder.email && (
                        <div>
                          <dt>Email</dt>
                          <dd>{selectedOrder.email}</dd>
                        </div>
                      )}
                      <div>
                        <dt>Address</dt>
                        <dd>
                          {selectedOrder.address}, {selectedOrder.city}
                          {selectedOrder.postalCode ? ` ${selectedOrder.postalCode}` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt>Shipping</dt>
                        <dd>{selectedOrder.shippingMethodLabel}</dd>
                      </div>
                      <div>
                        <dt>Payment</dt>
                        <dd>{selectedOrder.paymentMethod}</dd>
                      </div>
                      {selectedOrder.note && (
                        <div>
                          <dt>Note</dt>
                          <dd>{selectedOrder.note}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                </div>

                {/* Items */}
                <div className="adm-detail-card">
                  <h3>Items &amp; Total</h3>
                  <ul className="adm-item-list">
                    {selectedOrder.items.map((item) => (
                      <li key={item.variantId}>
                        <div className="adm-item-info">
                          {item.imageUrl && <img src={item.imageUrl} alt={item.title} />}
                          <div>
                            <strong>{item.title}</strong>
                            {item.variantTitle && (
                              <small className="adm-muted">{item.variantTitle}</small>
                            )}
                            <small className="adm-muted">
                              Qty {item.quantity} × {formatBdt(item.unitPrice)}
                            </small>
                          </div>
                        </div>
                        <strong>{formatBdt(item.unitPrice * item.quantity)}</strong>
                      </li>
                    ))}
                  </ul>
                  <div className="adm-totals">
                    <div>
                      <span>Subtotal</span>
                      <span>{formatBdt(selectedOrder.subtotal)}</span>
                    </div>
                    {(selectedOrder.discountAmount || 0) > 0 && (
                      <div>
                        <span>
                          Discount
                          {selectedOrder.discountCode ? ` (${selectedOrder.discountCode})` : ''}
                        </span>
                        <span>−{formatBdt(selectedOrder.discountAmount || 0)}</span>
                      </div>
                    )}
                    <div>
                      <span>Shipping</span>
                      <span>
                        {selectedOrder.shippingFee === 0
                          ? 'FREE'
                          : formatBdt(selectedOrder.shippingFee)}
                      </span>
                    </div>
                    <div className="adm-totals-grand">
                      <span>Total ({selectedOrder.currency})</span>
                      <span>{formatBdt(selectedOrder.total)}</span>
                    </div>
                  </div>
                </div>

                {/* Call Log */}
                <div className="adm-detail-card">
                  <h3>Call Log ({selectedOrder.callAttempts})</h3>
                  <div className="adm-call-compose">
                    <input
                      type="text"
                      placeholder="Optional call note…"
                      value={callNote}
                      onChange={(e) => setCallNote(e.target.value)}
                    />
                    <div className="adm-inline-actions">
                      <button
                        type="button"
                        className="adm-btn"
                        disabled={actionBusy}
                        onClick={() => void logCall('NO_ANSWER')}
                      >
                        Log No Answer
                      </button>
                      <button
                        type="button"
                        className="adm-btn"
                        disabled={actionBusy}
                        onClick={() => void logCall('SPOKE')}
                      >
                        Log Spoke
                      </button>
                    </div>
                  </div>
                  {selectedOrder.callNotes.length === 0 ? (
                    <p className="adm-muted">No calls logged yet.</p>
                  ) : (
                    <ul className="adm-call-timeline">
                      {[...selectedOrder.callNotes].reverse().map((entry, idx) => (
                        <li key={`${entry.at}-${idx}`}>
                          <span
                            className={`adm-badge ${
                              entry.outcome === 'NO_ANSWER' ? 'adm-badge-orange' : 'adm-badge-green'
                            }`}
                          >
                            {entry.outcome}
                          </span>
                          <span>{entry.note}</span>
                          <small className="adm-muted">
                            {formatDateTime(entry.at)} · {entry.by}
                          </small>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Sync & Tracking */}
                <div className="adm-detail-card">
                  <h3>Shopify &amp; Meta CAPI Sync</h3>
                  <dl className="adm-dl">
                    <div>
                      <dt>Shopify</dt>
                      <dd>
                        <span className={syncClass(selectedOrder.shopifySyncStatus)}>
                          {selectedOrder.shopifySyncStatus}
                        </span>{' '}
                        {selectedOrder.shopifyOrderName && (
                          <strong>
                            {shopifyAdminUrl ? (
                              <a
                                href={shopifyAdminUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="adm-phone-link"
                              >
                                {selectedOrder.shopifyOrderName} ↗
                              </a>
                            ) : (
                              selectedOrder.shopifyOrderName
                            )}
                          </strong>
                        )}
                        {selectedOrder.shopifySyncError && (
                          <div className="adm-error-text">{selectedOrder.shopifySyncError}</div>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Meta CAPI</dt>
                      <dd>
                        <span className={syncClass(selectedOrder.metaSyncStatus)}>
                          {selectedOrder.metaSyncStatus}
                        </span>{' '}
                        <small className="adm-muted">{selectedOrder.metaEventId}</small>
                        {selectedOrder.metaEventSentAt && (
                          <small className="adm-muted">
                            {' '}
                            · sent {formatDateTime(selectedOrder.metaEventSentAt)}
                          </small>
                        )}
                        {selectedOrder.metaSyncError && (
                          <div className="adm-error-text">{selectedOrder.metaSyncError}</div>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Attempts</dt>
                      <dd>{selectedOrder.syncAttempts}</dd>
                    </div>
                    <div>
                      <dt>Captured</dt>
                      <dd className="adm-pill-row">
                        <span className={selectedOrder.fbp ? 'adm-pill-ok' : 'adm-pill-miss'}>
                          fbp {selectedOrder.fbp ? '✓' : '—'}
                        </span>
                        <span className={selectedOrder.fbc ? 'adm-pill-ok' : 'adm-pill-miss'}>
                          fbc {selectedOrder.fbc ? '✓' : '—'}
                        </span>
                        <span
                          className={selectedOrder.clientIp ? 'adm-pill-ok' : 'adm-pill-miss'}
                        >
                          IP {selectedOrder.clientIp ? '✓' : '—'}
                        </span>
                        <span
                          className={selectedOrder.userAgent ? 'adm-pill-ok' : 'adm-pill-miss'}
                        >
                          UA {selectedOrder.userAgent ? '✓' : '—'}
                        </span>
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}

      {showConfirmModal && selectedOrder && (
        <div className="adm-modal-backdrop" onClick={() => setShowConfirmModal(false)}>
          <div className="adm-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Confirm Order #{selectedOrder.orderNumber}?</h3>
            <p>
              This will immediately create the order in <strong>Shopify</strong> and send the{' '}
              <strong>Purchase</strong> event to <strong>Meta CAPI</strong> using the customer’s
              captured tracking data.
            </p>
            <div className="adm-modal-total">
              Final Total: <strong>{formatBdt(selectedOrder.total)}</strong> ({selectedOrder.paymentMethod})
            </div>
            <div className="adm-inline-actions">
              <button
                type="button"
                className="adm-btn adm-btn-confirm"
                disabled={actionBusy}
                onClick={() => void handleConfirmOrder()}
              >
                {actionBusy ? 'Confirming…' : 'Yes, Confirm & Sync'}
              </button>
              <button
                type="button"
                className="adm-btn"
                disabled={actionBusy}
                onClick={() => setShowConfirmModal(false)}
              >
                Back
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

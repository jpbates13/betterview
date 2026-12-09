import { useCallback, useState } from 'react';
import TransactionModal, { type TransactionFormData } from '../TransactionModal';
import SplitTransactionModal from '../SplitTransactionModal';
import { createTransaction, deleteTransaction, overrideTransaction, splitTransaction, undoSplitTransaction, updateTransaction } from '../../dbQueries.js';
import { errorMessage, useMutation } from '../planning/shared';
import type { Transaction } from '../../types';

type SplitPayload = { splits: Array<{ description: string; category: string; amount: number }> };
type Notify = (type: 'success' | 'error', message: string) => void;

const describe = (tx: Transaction) => `${tx.date} | ${tx.description} | $${Math.abs(Number(tx.amount) || 0).toFixed(2)}`;

/**
 * Everything a transactions table can do to a row (exclude/include, edit, split, undo a
 * split, delete) and the edit and split dialogs, shared by every page with a table. Each
 * change goes through useMutation, so the pages refetch and Drive sync picks it up.
 */
export function useTransactionActions({ notify, categories }: { notify: Notify; categories?: string[] }) {
  const mutate = useMutation();
  const [editing, setEditing] = useState<{ mode: 'create' | 'edit'; tx: Transaction | null } | null>(null);
  const [splitting, setSplitting] = useState<Transaction | null>(null);

  const attempt = useCallback(async (change: Parameters<typeof mutate>[0], success: string | null, failure: string) => {
    try {
      await mutate(change);
      if (success) notify('success', success);
    } catch (err) {
      console.error(err);
      notify('error', errorMessage(err, failure));
    }
  }, [mutate, notify]);

  const onToggleOverride = useCallback((id: number, status: number | null) => (
    attempt((db) => overrideTransaction(db, id, status), null, 'Failed to update the manual override.')
  ), [attempt]);

  const onDelete = useCallback(async (tx: Transaction) => {
    if (!window.confirm(`Delete this transaction?\n\n${describe(tx)}\n\nThis action cannot be undone.`)) return;
    await attempt((db) => deleteTransaction(db, tx.id), 'Transaction deleted.', 'Failed to delete the transaction.');
  }, [attempt]);

  const onUndoSplit = useCallback(async (tx: Transaction) => {
    const message = `Undo split for this transaction group?\n\n${describe(tx)}\n\nThis will remove split child rows and restore the original parent transaction.`;
    if (!window.confirm(message)) return;
    await attempt((db) => undoSplitTransaction(db, tx.id), 'Split undone.', 'Failed to undo the split.');
  }, [attempt]);

  const onEdit = useCallback((tx: Transaction) => setEditing({ mode: 'edit', tx }), []);
  const onSplit = useCallback((tx: Transaction) => setSplitting(tx), []);
  const openCreate = useCallback(() => setEditing({ mode: 'create', tx: null }), []);

  // Errors here stay in the dialog, which shows them.
  const save = async (formData: TransactionFormData & { tags: string[] }) => {
    const { tags: _tags, ...fields } = formData;
    void _tags; // The dialog saves tags once the row exists.
    if (editing?.mode === 'edit' && editing.tx) {
      const id = editing.tx.id;
      await mutate((db) => updateTransaction(db, id, { ...editing.tx, ...fields }));
      notify('success', 'Transaction updated.');
      return { id };
    }
    const result = await mutate((db) => createTransaction(db, { ...fields, manual_override: 0 }));
    notify('success', 'Transaction created.');
    return { id: Number(result.id) };
  };

  const split = async (payload: SplitPayload) => {
    if (!splitting) return;
    const id = splitting.id;
    await mutate((db) => splitTransaction(db, id, payload));
    notify('success', 'Transaction split.');
  };

  const dialogs = (
    <>
      <TransactionModal
        isOpen={editing !== null}
        onClose={() => setEditing(null)}
        mode={editing?.mode ?? 'edit'}
        initialData={editing?.tx}
        onSubmit={save}
        categories={categories}
      />
      <SplitTransactionModal
        isOpen={splitting !== null}
        transaction={splitting}
        onClose={() => setSplitting(null)}
        onSubmit={split}
      />
    </>
  );

  return { tableActions: { onToggleOverride, onEdit, onSplit, onUndoSplit, onDelete }, openCreate, dialogs };
}

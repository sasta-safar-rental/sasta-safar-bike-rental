const db = require('./db');

// Business expenses - one row per expense in the `expenses` table.

function rowToExpense(row) {
  return {
    id: row.id,
    category: row.category,
    amount: row.amount,
    date: row.date, // 'YYYY-MM-DD'
    mode: row.mode,
    note: row.note,
    gstAmount: row.gst_amount,
    supplierGstin: row.supplier_gstin,
    vehicleId: row.vehicle_id,
    vehicleRegNo: row.vehicle_reg_no,
    vehicleMakeModel: row.vehicle_make_model,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

async function create(expense) {
  const { rows } = await db.query(
    `INSERT INTO expenses
       (category, amount, date, mode, note, gst_amount, supplier_gstin, vehicle_id, vehicle_reg_no, vehicle_make_model)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      expense.category,
      expense.amount,
      expense.date,
      expense.mode || 'Cash',
      expense.note || '',
      expense.gstAmount || 0,
      expense.supplierGstin || '',
      expense.vehicleId || null,
      expense.vehicleRegNo || null,
      expense.vehicleMakeModel || null,
    ],
  );
  return rowToExpense(rows[0]);
}

async function list() {
  const { rows } = await db.query('SELECT * FROM expenses ORDER BY id DESC');
  return rows.map(rowToExpense);
}

async function remove(id) {
  if (!Number.isInteger(Number(id))) return false;
  const { rowCount } = await db.query('DELETE FROM expenses WHERE id = $1', [Number(id)]);
  return rowCount > 0;
}

module.exports = { create, list, remove };

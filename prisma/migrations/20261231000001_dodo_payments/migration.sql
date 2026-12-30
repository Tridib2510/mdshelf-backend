-- Razorpay is replaced by Dodo Payments. Rename the columns so rows already in
-- the table stay as payment history; old Razorpay ids never match a Dodo id.
ALTER TABLE "payments" RENAME COLUMN "razorpay_order_id" TO "dodo_session_id";
ALTER TABLE "payments" RENAME COLUMN "razorpay_payment_id" TO "dodo_payment_id";

ALTER INDEX "payments_razorpay_order_id_key" RENAME TO "payments_dodo_session_id_key";
ALTER INDEX "payments_razorpay_payment_id_key" RENAME TO "payments_dodo_payment_id_key";

# Finance user guide

This guide covers the finance workflows available in the app: payables, salary imports, payments, bank statements, reconciliation and reports.

## Maintain stores and employees

Use **Stores** and **Employees** to maintain the records used by bills and payroll. Add a bank account while uploading a statement. Available fields depend on your permissions.

Vendors and expense categories appear as form choices, but the app has no screens for adding or editing them. Company records are also not managed in the app.

## Create and generate payables

### Create a payable

1. Open **Payables** and select **New payable**.
2. Choose a store and category. Add a vendor or employee when relevant.
3. Enter the billing period and due date.
4. Enter the amount. Leave it blank for a variable bill that will be priced later.
5. Add a description, invoice number or notes, then save.

A variable bill appears as **Awaiting amount** until someone enters the amount from its detail view.

### Set up recurring expenses

1. Open **Recurring expenses** and select **New template**.
2. Choose the store, category, expense type and frequency. Add a vendor or bank account when relevant.
3. Set the amount, due day and start date. Variable templates can leave the amount blank.
4. Save the template.

To create bills for a period, use **Generate payables** on the Recurring expenses page, choose the period and select **Generate now**. The result shows created templates, existing payables and inactive templates skipped. Running generation again does not duplicate payables already created for that period.

## Import salaries

1. Open **Salaries** and download the template.
2. Choose the billing period and upload an `.xlsx` or `.csv` file. Save legacy `.xls` workbooks as XLSX first.
3. Review the preview. Resolve row errors or warnings before continuing.
4. Confirm the import. Valid rows create salary records and linked payables.

For hourly employees, leave Net Salary Payable blank and provide working hours; the app calculates base pay using the saved hourly rate. Fixed employees can leave net blank to use their saved monthly amount. Overtime pay, bonuses and deductions are entered as amounts. A supplied net amount remains authoritative, and the app does not calculate payroll taxes. The preview displays each calculated amount before confirmation. Re-importing the same file does not create a second import batch.

## Record and verify payments

1. Open **Payments** and select **Record payment**. You can also start from a payable's detail view.
2. Select one or more payables and enter the amount allocated to each.
3. Choose the payment date and method. Select the bank or card account for non-cash payments.
4. Add a check number, bank reference or memo when available, then record the payment.

A recorded payment updates the payable's paid amount. It does not prove that the bank processed the payment. Users with the required permission can approve or reverse payments.

Cash is verified separately. Open the payment, choose **Verify cash evidence**, and enter the evidence note. Cash verification does not create a bank match.

## Upload bank statements

1. Open **Statements** and select **Upload statement**.
2. Choose a bank account, or select **Add account** and enter the bank or card provider, account name and last four digits.
3. Choose the statement period and upload a `.csv`, `.xlsx` or `.pdf` file. Save legacy `.xls` workbooks as XLSX first. Opening and closing balances are optional.
4. Review the preview for errors, duplicate transactions and balance differences.
5. Import the statement.

If a statement cannot be read locally, it may be sent to OpenAI for extraction when that feature is configured. Check every date, amount, and debit or credit direction against the original before importing.

The app stores imported transactions, checks for duplicate files and duplicate transaction rows, then runs reconciliation automatically when your role permits it. It does not connect to a bank feed.

## Reconcile payments

1. Open **Reconciliation** and select a bank account if needed.
2. Select **Run** to create or refresh match suggestions.
3. Review the payment and bank transaction details before confirming a suggestion.
4. Use **Manual match** when the correct payment is not suggested. Use **Record missing payment** when a bank debit has no payment record.
5. Reverse a confirmed match with a reason if it was entered in error.

The engine considers amount, date, references and other available evidence. An amount match alone is not enough to confirm a payment. The page also lists open reconciliation exceptions and the actions available to your role.

When a payment is marked paid but remains unmatched after a statement covering its date is uploaded, the app creates a high-priority in-app notification. It links to **Reconciliation** and clears after the payment is fully matched. It does not mark the payment bank-verified on its own and does not send email or push alerts.

## Reports

Open **Reports** to view payables, aging, expense matrix, store profile and month-over-month comparison data. Use the period, store and category filters where available. Supported reports can be exported to XLSX.

The app does not currently provide a period close/reopen workflow or a separate exception-management page.

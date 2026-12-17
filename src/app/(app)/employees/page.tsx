"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter } from "@/components/state-store-filter";
import { stateCode, US_STATES } from "@/lib/us-states";
import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy, Plus } from "lucide-react";
import { api, downloadFile, formatApiError } from "@/lib/client";
import { centsToMajorString, formatCents, parseAmountToCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import { hasPermission } from "@/lib/auth/access";
import { PAYMENT_METHOD_LABELS, PERMISSIONS } from "@/lib/constants";
import { EMAIL_ERROR, OPTIONAL_EMAIL_HINT, isValidEmail } from "@/lib/validation";
import { useApp } from "@/components/providers";
import { SpreadsheetImportButton } from "@/components/imports/spreadsheet-import-button";
import { EmployeeStoreCell, type StoreAssignmentHistoryEntry } from "@/components/store-assignments-cell";
import {
  Alert,
  Button,
  Card,
  DataTable,
  DatePicker,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  Field,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  RowActions,
  Select,
  StatusBadge,
  Textarea,
  toast,
} from "@/components/ui";

interface StoreOption {
  id: string;
  name: string;
  state?: string | null;
}

interface EmployeeRow {
  id: string;
  state?: string | null;
  name: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  status: string;
  salaryType: string;
  fixedSalaryCents: number | null;
  hourlyRateCents: number | null;
  paymentMethod: string | null;
  payrollRef: string | null;
  bankName: string | null;
  bankAccountLast4: string | null;
  ssn?: string | null;
  dateOfBirth?: string | null;
  bankAccount?: string | null;
  bankRouting?: string | null;
  driverLicenseNumber?: string | null;
  zelleDetails?: string | null;
  bankVerification?: { status: string; sentAmountCents: number | null; submittedAmountCents: number | null; initiatedAt: string | null; verifiedAt: string | null } | null;
  documents?: { id: string; type: string; fileName: string; mimeType: string; sizeBytes: number; createdAt: string }[];
  privateDataPresent?: { ssn: boolean; dateOfBirth: boolean; bankAccount: boolean; bankRouting: boolean; driverLicenseNumber: boolean; zelleDetails: boolean };
  employmentStartDate: string | null;
  notes: string | null;
  store: { id: string; name: string; state?: string | null } | null;
  assignedStores?: { id: string; name: string; state?: string | null }[];
  storeHistory?: StoreAssignmentHistoryEntry[];
}

interface EmployeePrivateNote {
  id: string;
  type: "CHAT_TRANSCRIPT" | "NOTE";
  content: string;
  createdAt: string;
}

interface EmployeeFormState {
  firstName: string;
  lastName: string;
  state: string;
  storeId: string;
  storeIds: string[];
  email: string;
  phone: string;
  address: string;
  status: string;
  salaryType: string;
  fixedSalary: string;
  hourlyRate: string;
  paymentMethod: string;
  payrollRef: string;
  bankName: string;
  bankAccountLast4: string;
  ssn: string;
  dateOfBirth: string;
  bankAccount: string;
  bankRouting: string;
  driverLicenseNumber: string;
  zelleDetails: string;
  employmentStartDate: string;
  notes: string;
}

const EMPLOYEE_STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "ON_LEAVE", label: "On leave" },
  { value: "TERMINATED", label: "Terminated" },
];
const SALARY_TYPE_OPTIONS = [
  { value: "FIXED", label: "Fixed" },
  { value: "HOURLY", label: "Hourly" },
];

function emptyForm(): EmployeeFormState {
  return {
    firstName: "",
    lastName: "",
    state: "",
    storeId: "",
    storeIds: [],
    email: "",
    phone: "",
    address: "",
    status: "ACTIVE",
    salaryType: "FIXED",
    fixedSalary: "",
    hourlyRate: "",
    paymentMethod: "",
    payrollRef: "",
    bankName: "",
    bankAccountLast4: "",
    ssn: "",
    dateOfBirth: "",
    bankAccount: "",
    bankRouting: "",
    driverLicenseNumber: "",
    zelleDetails: "",
    employmentStartDate: "",
    notes: "",
  };
}

function formFromRow(row: EmployeeRow): EmployeeFormState {
  const activeStoreIds = [...new Set([
    ...(row.store?.id ? [row.store.id] : []),
    ...(row.assignedStores ?? []).map((s) => s.id),
  ])];
  return {
    firstName: row.firstName || row.name.trim().split(/\s+/)[0] || "",
    lastName: row.lastName || row.name.trim().split(/\s+/).slice(1).join(" "),
    state: row.state ?? row.store?.state ?? "",
    storeId: row.store?.id ?? activeStoreIds[0] ?? "",
    storeIds: activeStoreIds,
    email: row.email ?? "",
    phone: row.phone ?? "",
    address: row.address ?? "",
    status: row.status,
    salaryType: row.salaryType,
    fixedSalary: row.fixedSalaryCents != null ? centsToMajorString(row.fixedSalaryCents) : "",
    hourlyRate: row.hourlyRateCents != null ? centsToMajorString(row.hourlyRateCents) : "",
    paymentMethod: row.paymentMethod ?? "",
    payrollRef: row.payrollRef ?? "",
    bankName: row.bankName ?? "",
    bankAccountLast4: row.bankAccountLast4 ?? "",
    ssn: row.ssn ?? "",
    dateOfBirth: toDateInput(row.dateOfBirth),
    bankAccount: row.bankAccount ?? "",
    bankRouting: row.bankRouting ?? "",
    driverLicenseNumber: row.driverLicenseNumber ?? "",
    zelleDetails: row.zelleDetails ?? "",
    employmentStartDate: toDateInput(row.employmentStartDate),
    notes: row.notes ?? "",
  };
}

function toCents(value: string): number | null {
  if (!value.trim()) return null;
  return parseAmountToCents(value);
}

export default function EmployeesPage() {
  const { companyId, user, refreshKey } = useApp();
  const canManage = hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE);
  const canManageSensitive = hasPermission(user, PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE);

  const [rows, setRows] = React.useState<EmployeeRow[]>([]);
  const [stores, setStores] = React.useState<StoreOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);

  const [stateFilter, setStateFilter] = React.useState("");
  const [storeFilter, setStoreFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [query, setQuery] = React.useState("");

  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<EmployeeRow | null>(null);
  const [form, setForm] = React.useState<EmployeeFormState>(emptyForm);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [emailAttempted, setEmailAttempted] = React.useState(false);
  const emailRef = React.useRef<HTMLInputElement>(null);
  const [profileLinkEmployee, setProfileLinkEmployee] = React.useState<{ id: string; name: string } | null>(null);
  const [profileLink, setProfileLink] = React.useState<{ url: string; expiresAt: string } | null>(null);
  const [profileLinkBusy, setProfileLinkBusy] = React.useState(false);
  const [profileLinkError, setProfileLinkError] = React.useState<string | null>(null);
  const [verificationEmployee, setVerificationEmployee] = React.useState<EmployeeRow | null>(null);
  const [verificationLink, setVerificationLink] = React.useState<string | null>(null);
  const [verificationBusy, setVerificationBusy] = React.useState(false);
  const [verificationError, setVerificationError] = React.useState<string | null>(null);
  const [depositAmount, setDepositAmount] = React.useState("");
  const [privateNotes, setPrivateNotes] = React.useState<EmployeePrivateNote[]>([]);
  const [privateNote, setPrivateNote] = React.useState("");
  const [privateNoteBusy, setPrivateNoteBusy] = React.useState(false);

  React.useEffect(() => {
    if (!companyId) return;
    api
      .get<StoreOption[]>(`/api/stores?companyId=${companyId}`)
      .then(setStores)
      .catch(() => setStores([]));
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ companyId });
      if (storeFilter) params.set("storeId", storeFilter);
      if (stateFilter) params.set("state", stateFilter);
      if (statusFilter) params.set("status", statusFilter);
      setRows(await api.get<EmployeeRow[]>(`/api/employees?${params.toString()}`));
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, storeFilter, stateFilter, statusFilter]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm());
    setFormError(null);
    setEmailError(null);
    setEmailAttempted(false);
    setOpen(true);
  };

  const openEdit = (row: EmployeeRow) => {
    setEditing(row);
    setForm(formFromRow(row));
    setFormError(null);
    setEmailError(null);
    setEmailAttempted(false);
    setOpen(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setEmailAttempted(true);
    if (!form.firstName.trim() || (!editing && !form.lastName.trim()) || (!editing && form.storeIds.length === 0 && !form.storeId)) {
      setFormError(!form.firstName.trim() ? "Enter the employee’s first name." : !editing && !form.lastName.trim() ? "Enter the employee’s last name." : "Choose at least one store for the employee.");
      return;
    }
    if (form.email.trim() && !isValidEmail(form.email)) {
      setEmailError(EMAIL_ERROR);
      emailRef.current?.focus();
      return;
    }
    setEmailError(null);
    setSaving(true);
    setFormError(null);
    setSuccess(null);
    try {
      const storeIds = form.storeIds.length ? form.storeIds : form.storeId ? [form.storeId] : [];
      const payload = {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        name: `${form.firstName.trim()} ${form.lastName.trim()}`.trim(),
        companyId,
        state: form.state || null,
        storeId: storeIds[0] ?? null,
        storeIds,
        email: form.email.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
        status: form.status,
        salaryType: form.salaryType,
        fixedSalaryCents: form.salaryType === "FIXED" ? toCents(form.fixedSalary) : null,
        hourlyRateCents: form.salaryType === "HOURLY" ? toCents(form.hourlyRate) : null,
        paymentMethod: form.paymentMethod || null,
        payrollRef: form.payrollRef.trim(),
        bankName: form.bankName.trim(),
        bankAccountLast4: form.bankAccountLast4.trim(),
        ...(canManageSensitive ? {
          ssn: form.ssn.trim(),
          dateOfBirth: form.dateOfBirth || null,
          bankAccount: form.bankAccount.trim(),
          bankRouting: form.bankRouting.trim(),
          driverLicenseNumber: form.driverLicenseNumber.trim(),
          zelleDetails: form.zelleDetails.trim(),
        } : {}),
        employmentStartDate: form.employmentStartDate || undefined,
        notes: form.notes.trim(),
      };
      if (editing) {
        await api.patch(`/api/employees/${editing.id}`, payload);
        setSuccess(`Employee ${payload.name} updated.`);
        toast.success(`Employee ${payload.name} updated`);
      } else {
        const created = await api.post<{ id: string; name: string }>("/api/employees", payload);
        setSuccess(`Employee ${payload.name} created.`);
        toast.success(`Employee ${payload.name} created`);
        setOpen(false);
        await load();
        await createProfileLink(created);
        return;
      }
      setOpen(false);
      await load();
    } catch (err) {
      const msg = formatApiError(err);
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const createProfileLink = async (row: { id: string; name: string }) => {
    setProfileLinkEmployee(row);
    setProfileLink(null);
    setProfileLinkError(null);
    setProfileLinkBusy(true);
    try {
      const result = await api.post<{ url: string; expiresAt: string }>(`/api/employees/${row.id}/profile-link`);
      setProfileLink(result);
      try {
        await navigator.clipboard.writeText(result.url);
        toast.success("Employee link copied");
      } catch {
        toast.success("Employee link ready to copy");
      }
    } catch (err) {
      const message = formatApiError(err);
      setProfileLinkError(message);
      toast.error(message);
    } finally {
      setProfileLinkBusy(false);
    }
  };

  const copyProfileLink = async () => {
    if (!profileLink) return;
    try {
      await navigator.clipboard.writeText(profileLink.url);
      toast.success("Employee link copied");
    } catch {
      setProfileLinkError("Clipboard access is unavailable. Select the link and copy it manually.");
    }
  };

  const [statusBusy, setStatusBusy] = React.useState(false);
  const changeStatus = async (row: EmployeeRow, status: string) => {
    if (statusBusy) return;
    const action = status === "ACTIVE" ? "Reactivate" : status === "TERMINATED" ? "Terminate" : "Place on leave";
    if (!window.confirm(`${action} ${row.name}? Existing salary records will be retained.`)) return;
    setStatusBusy(true);
    try {
      await api.patch(`/api/employees/${row.id}`, { status });
      await load();
      toast.success("Employee status updated");
    } catch (err) { toast.error(formatApiError(err)); }
    finally { setStatusBusy(false); }
  };

  const openVerification = async (row: EmployeeRow) => {
    setVerificationEmployee(row);
    setVerificationLink(null);
    setVerificationError(null);
    setPrivateNote("");
    setDepositAmount(row.bankVerification?.sentAmountCents != null ? centsToMajorString(row.bankVerification.sentAmountCents) : "");
    setPrivateNotes([]);
    setVerificationBusy(true);
    try {
      setPrivateNotes(await api.get<EmployeePrivateNote[]>(`/api/employees/${row.id}/private-notes`));
    } catch (err) {
      setVerificationError(formatApiError(err));
    } finally {
      setVerificationBusy(false);
    }
  };

  const savePrivateNote = async (review?: string) => {
    if (!verificationEmployee || !(review ?? privateNote).trim() || privateNoteBusy) return;
    setPrivateNoteBusy(true);
    setVerificationError(null);
    try {
      await api.post(`/api/employees/${verificationEmployee.id}/private-notes`, { type: review ? "NOTE" : "CHAT_TRANSCRIPT", content: review ?? privateNote });
      if (!review) setPrivateNote("");
      setPrivateNotes(await api.get<EmployeePrivateNote[]>(`/api/employees/${verificationEmployee.id}/private-notes`));
      toast.success(review ? "Document review recorded" : "Transcript saved securely");
    } catch (err) {
      setVerificationError(formatApiError(err));
    } finally {
      setPrivateNoteBusy(false);
    }
  };

  const startBankVerification = async () => {
    if (!verificationEmployee || verificationBusy) return;
    setVerificationBusy(true);
    setVerificationError(null);
    try {
      const result = await api.post<{ url: string; expiresAt: string }>(`/api/employees/${verificationEmployee.id}/bank-verification`, {
        sentAmountCents: parseAmountToCents(depositAmount),
      });
      setVerificationLink(result.url);
      await navigator.clipboard.writeText(result.url).catch(() => undefined);
      toast.success("Verification link created");
      await load();
    } catch (err) {
      setVerificationError(formatApiError(err));
    } finally {
      setVerificationBusy(false);
    }
  };

  if (!companyId) return <LoadingBlock />;

  const q = query.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (stateFilter && !storeFilter && stateCode(row.state ?? row.store?.state) !== stateFilter) return false;
    if (!q) return true;
    return (
      row.name.toLowerCase().includes(q) ||
      (row.email ?? "").toLowerCase().includes(q) ||
      (row.phone ?? "").toLowerCase().includes(q) ||
      (row.address ?? "").toLowerCase().includes(q) ||
      [row.store?.name ?? "", ...(row.assignedStores ?? []).map((store) => store.name)].join(" ").toLowerCase().includes(q)
    );
  });
  const hasEmployeeFilters = Boolean(query || stateFilter || storeFilter || statusFilter);
  const clearEmployeeFilters = () => {
    setQuery("");
    setStateFilter("");
    setStoreFilter("");
    setStatusFilter("");
  };

  const updateEmployeeStores = async (employeeId: string, nextStoreIds: string[]) => {
    try {
      await api.patch(`/api/employees/${employeeId}`, {
        storeId: nextStoreIds[0] ?? null,
        storeIds: nextStoreIds,
      });
      toast.success("Employee stores updated");
      await load();
    } catch (err) {
      const message = formatApiError(err);
      toast.error(message);
      throw err;
    }
  };

  const columns: ColumnDef<EmployeeRow, unknown>[] = [
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => <span className="whitespace-nowrap font-medium text-foreground">{row.original.name}</span>,
    },
    {
      id: "state",
      accessorFn: (r) => r.state ?? r.store?.state ?? "",
      header: "State",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">{row.original.state ?? row.original.store?.state ?? "—"}</span>
      ),
    },
    {
      id: "phone",
      accessorFn: (r) => r.phone ?? "",
      header: "Phone",
      cell: ({ row }) => <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">{row.original.phone || "—"}</span>,
    },
    {
      id: "email",
      accessorFn: (r) => r.email ?? "",
      header: "Email",
      cell: ({ row }) => <span className="whitespace-nowrap text-xs text-muted-foreground">{row.original.email || "—"}</span>,
    },
    {
      id: "store",
      accessorFn: (r) => {
        const list = r.assignedStores?.length ? r.assignedStores : r.store ? [r.store] : [];
        return list.map((s) => s.name).join(", ");
      },
      header: "Store",
      cell: ({ row }) => {
        const currentStores = row.original.assignedStores?.length
          ? row.original.assignedStores
          : row.original.store
            ? [row.original.store]
            : [];
        return (
          <EmployeeStoreCell
            currentStores={currentStores}
            history={row.original.storeHistory ?? []}
            allStores={stores}
            mode="multi"
            editable={canManage}
            ariaLabel={`Stores for ${row.original.name}`}
            onSaveMultiple={(nextIds) => updateEmployeeStores(row.original.id, nextIds)}
          />
        );
      },
    },
    {
      accessorKey: "salaryType",
      header: "Pay type",
      cell: ({ row }) => (row.original.salaryType === "HOURLY" ? "Hourly" : "Fixed"),
    },
    {
      id: "pay",
      accessorFn: (r) => r.fixedSalaryCents ?? r.hourlyRateCents ?? 0,
      header: "Rate / salary",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="whitespace-nowrap tabular-nums">
          {row.original.salaryType === "HOURLY"
            ? row.original.hourlyRateCents != null
              ? `${formatCents(row.original.hourlyRateCents)}/hr`
              : "—"
            : row.original.fixedSalaryCents != null
              ? formatCents(row.original.fixedSalaryCents)
              : "—"}
        </span>
      ),
    },
    {
      id: "paymentMethod",
      accessorFn: (r) => r.paymentMethod ?? "",
      header: "Payment method",
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {row.original.paymentMethod ? PAYMENT_METHOD_LABELS[row.original.paymentMethod] ?? row.original.paymentMethod : "—"}
        </span>
      ),
    },
    {
      id: "bankName",
      accessorFn: (r) => r.bankName ?? "",
      header: "Bank",
      cell: ({ row }) => <span className="whitespace-nowrap text-xs text-muted-foreground">{row.original.bankName || "—"}</span>,
    },
    {
      id: "bankAccountLast4",
      accessorFn: (r) => r.bankAccountLast4 ?? "",
      header: "Account",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
          {row.original.bankAccountLast4 ? `••••${row.original.bankAccountLast4}` : "—"}
        </span>
      ),
    },
    {
      id: "bankVerification",
      accessorFn: (r) => r.bankVerification?.status ?? "NOT_STARTED",
      header: "Bank verification",
      cell: ({ row }) => {
        const status = row.original.bankVerification?.status;
        const label = status === "VERIFIED" ? "Verified" : status === "PENDING_EMPLOYEE" ? "Awaiting employee" : status === "PENDING_DEPOSIT" ? "Needs deposit" : "Not started";
        return (
          <StatusBadge
            status={status === "VERIFIED" ? "ACTIVE" : status === "PENDING_EMPLOYEE" || status === "PENDING_DEPOSIT" ? "PENDING" : "INACTIVE"}
            label={label}
          />
        );
      },
    },
    {
      id: "employmentStartDate",
      accessorFn: (r) => toDateInput(r.employmentStartDate),
      header: "Start date",
      cell: ({ row }) => <span className="text-xs tabular-nums">{toDateInput(row.original.employmentStartDate) || "—"}</span>,
    },
    {
      id: "documents",
      header: "Documents",
      cell: ({ row }) => canManageSensitive ? <Button variant="ghost" size="sm" onClick={() => void openVerification(row.original)}>View ({row.original.documents?.length ?? 0})</Button> : "—",
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      enableHiding: false,
      meta: { align: "right", width: "4rem" },
      cell: ({ row }) =>
        canManage || canManageSensitive ? (
          <RowActions label={`Open actions for ${row.original.name}`}>
            <DropdownMenuLabel>Employee actions</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {canManage && <DropdownMenuItem onSelect={() => openEdit(row.original)}>Edit employee</DropdownMenuItem>}
            {canManage && row.original.status !== "ACTIVE" && <DropdownMenuItem disabled={statusBusy} onSelect={() => void changeStatus(row.original, "ACTIVE")}>Reactivate</DropdownMenuItem>}
            {canManage && row.original.status === "ACTIVE" && <DropdownMenuItem disabled={statusBusy} onSelect={() => void changeStatus(row.original, "ON_LEAVE")}>Place on leave</DropdownMenuItem>}
            {canManage && row.original.status !== "TERMINATED" && <DropdownMenuItem disabled={statusBusy} onSelect={() => void changeStatus(row.original, "TERMINATED")}>Terminate employee</DropdownMenuItem>}
            {canManage && row.original.status === "ACTIVE" && <DropdownMenuItem onSelect={() => void createProfileLink(row.original)}>Create details link</DropdownMenuItem>}
            {canManageSensitive && <DropdownMenuItem onSelect={() => void openVerification(row.original)}>Bank verification & records</DropdownMenuItem>}
          </RowActions>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Employees"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <SpreadsheetImportButton entity="employees" companyId={companyId} onDone={load} />
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" strokeWidth={1.5} /> New employee
              </Button>
            </div>
          ) : null
        }
      />

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {success && <Alert tone="success" className="mb-4">{success}</Alert>}

      <Card className="overflow-hidden">
        {loading ? (
          <LoadingBlock />
        ) : (
          <DataTable
            ariaLabel="Employees"
            data={filtered}
            columns={columns}
            stickyFirstColumn
            emptyTitle={hasEmployeeFilters ? "No employees match those filters" : "No employees yet"}
            emptyAction={hasEmployeeFilters ? <Button variant="secondary" onClick={clearEmployeeFilters}>Clear filters</Button> : canManage ? <Button onClick={openCreate}>New employee</Button> : undefined}
            toolbar={
              <>
                <FilterBar active={hasEmployeeFilters} onClear={clearEmployeeFilters}>
                  <FilterSearch
                    value={query}
                    onChange={setQuery}
                    placeholder="Search employees"
                    ariaLabel="Search employees"
                  />
                  <FilterDivider />
                  <StateStoreFilter
                    stores={stores}
                    state={stateFilter}
                    storeId={storeFilter}
                    onStateChange={setStateFilter}
                    onStoreChange={setStoreFilter}
                  />
                  <FilterDivider />
                  <FilterPanel active={Boolean(statusFilter)} onClear={() => setStatusFilter("")}>
                    <Select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by employee status">
                      <option value="">All statuses</option>
                      {EMPLOYEE_STATUS_OPTIONS.map((status) => (
                        <option key={status.value} value={status.value}>
                          {status.label}
                        </option>
                      ))}
                    </Select>
                  </FilterPanel>
                </FilterBar>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {filtered.length} {filtered.length === 1 ? "employee" : "employees"}
                </span>
              </>
            }
          />
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Edit ${editing.name}` : "New employee"}
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="employee-form" loading={saving}>
              {editing ? "Save changes" : "Create employee"}
            </Button>
          </>
        }
      >
        <form id="employee-form" onSubmit={submit} noValidate className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First name">
              <Input value={form.firstName} onChange={(event) => setForm({ ...form, firstName: event.target.value })} required autoComplete="given-name" />
            </Field>
            <Field label="Last name">
              <Input value={form.lastName} onChange={(event) => setForm({ ...form, lastName: event.target.value })} autoComplete="family-name" required={!editing} />
            </Field>
            <Field label={editing ? "Assigned stores" : "Store"} className={editing ? "sm:col-span-2" : undefined}>
              {editing ? (
                <div className="space-y-2 rounded-lg border border-border bg-input p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {form.storeIds.length === 0
                        ? "No generic store (state-based)"
                        : `${form.storeIds.length} ${form.storeIds.length === 1 ? "store" : "stores"} selected`}
                    </span>
                    {form.storeIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, storeId: "", storeIds: [] })}
                        className="font-medium text-primary hover:underline"
                      >
                        Clear to state-only
                      </button>
                    )}
                  </div>
                  <div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {stores.map((store) => {
                      const checked = form.storeIds.includes(store.id);
                      return (
                        <label
                          key={store.id}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-foreground hover:bg-muted"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const nextIds = e.target.checked
                                ? [...new Set([...form.storeIds, store.id])]
                                : form.storeIds.filter((id) => id !== store.id);
                              setForm({ ...form, storeIds: nextIds, storeId: nextIds[0] ?? "" });
                            }}
                            className="size-3.5 rounded border-border accent-primary"
                          />
                          <span className="truncate">{store.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <Select
                  value={form.storeId}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    setForm({ ...form, storeId: nextId, storeIds: nextId ? [nextId] : [] });
                  }}
                  required
                >
                  <option value="">Choose store…</option>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {editing && <>
            <Field label="State">
              <Select value={form.state} onChange={(event) => setForm({ ...form, state: event.target.value })}>
                <option value="">Select state…</option>
                {US_STATES.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Employment start">
              <DatePicker
                value={form.employmentStartDate}
                onChange={(val) => setForm({ ...form, employmentStartDate: val })}
                allowClear
              />
            </Field>
            <Field label="Status">
              <Select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
                {EMPLOYEE_STATUS_OPTIONS.map((status) => (
                  <option key={status.value} value={status.value}>
                    {status.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Email" hint={OPTIONAL_EMAIL_HINT} error={emailError ?? undefined}>
              <Input
                ref={emailRef}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={form.email}
                onChange={(event) => {
                  const value = event.target.value;
                  setForm({ ...form, email: value });
                  if (emailAttempted) setEmailError(value.trim() && !isValidEmail(value) ? EMAIL_ERROR : null);
                }}
              />
            </Field>
            <Field label="Phone">
              <Input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
            </Field>
            <Field label="Address" className="sm:col-span-2">
              <Input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} />
            </Field>
            <Field label="Payment method">
              <Select
                value={form.paymentMethod}
                onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}
              >
                <option value="">Not set</option>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Salary type">
              <Select value={form.salaryType} onChange={(event) => setForm({ ...form, salaryType: event.target.value })}>
                {SALARY_TYPE_OPTIONS.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </Select>
            </Field>
            {form.salaryType === "FIXED" ? (
              <Field label="Fixed salary (monthly)">
                <Input
                  inputMode="decimal"
                  value={form.fixedSalary}
                  onChange={(event) => setForm({ ...form, fixedSalary: event.target.value })}
                  placeholder="0.00"
                />
              </Field>
            ) : (
              <Field label="Hourly rate">
                <Input
                  inputMode="decimal"
                  value={form.hourlyRate}
                  onChange={(event) => setForm({ ...form, hourlyRate: event.target.value })}
                  placeholder="0.00"
                />
              </Field>
            )}
            <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
              <Field label="Bank name">
                <Input value={form.bankName} onChange={(event) => setForm({ ...form, bankName: event.target.value })} />
              </Field>
              <Field label="Bank account (last 4)">
                <Input
                  value={form.bankAccountLast4}
                  maxLength={4}
                  onChange={(event) => setForm({ ...form, bankAccountLast4: event.target.value.replace(/\D/g, "").slice(0, 4) })}
                />
              </Field>
            </div>
            <Field label="Payroll reference">
              <Input value={form.payrollRef} onChange={(event) => setForm({ ...form, payrollRef: event.target.value })} />
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <Textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
            </Field>
            {canManageSensitive && (
              <section className="space-y-3 border-t border-border pt-4 sm:col-span-2">
                <h3 className="text-sm font-medium text-foreground">Private payroll details</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="SSN">
                    <Input autoComplete="off" value={form.ssn} onChange={(event) => setForm({ ...form, ssn: event.target.value })} />
                  </Field>
                  <Field label="Date of birth">
                    <Input type="date" autoComplete="bday" value={form.dateOfBirth} onChange={(event) => setForm({ ...form, dateOfBirth: event.target.value })} />
                  </Field>
                  <Field label="Bank account number">
                    <Input autoComplete="off" value={form.bankAccount} onChange={(event) => setForm({ ...form, bankAccount: event.target.value })} />
                  </Field>
                  <Field label="Bank routing number">
                    <Input autoComplete="off" value={form.bankRouting} onChange={(event) => setForm({ ...form, bankRouting: event.target.value })} />
                  </Field>
                  <Field label="Driver’s license number">
                    <Input autoComplete="off" value={form.driverLicenseNumber} onChange={(event) => setForm({ ...form, driverLicenseNumber: event.target.value })} />
                  </Field>
                  <Field label="Zelle details" hint="Email address or phone number">
                    <Input autoComplete="off" value={form.zelleDetails} onChange={(event) => setForm({ ...form, zelleDetails: event.target.value })} />
                  </Field>
                </div>
              </section>
            )}
            </>}
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(profileLinkEmployee)}
        onClose={() => { if (!profileLinkBusy) setProfileLinkEmployee(null); }}
        title={profileLinkEmployee ? `Details link · ${profileLinkEmployee.name}` : "Employee details link"}
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setProfileLinkEmployee(null)} disabled={profileLinkBusy}>Close</Button>
            {profileLink && <Button onClick={() => void copyProfileLink()}><Copy className="size-4" strokeWidth={1.75} /> Copy link</Button>}
          </>
        }
      >
        <div className="space-y-4">
          {profileLinkError && <Alert tone="error">{profileLinkError}</Alert>}
          {profileLinkBusy ? (
            <p className="text-sm text-muted-foreground">Creating an employee link…</p>
          ) : profileLink ? (
            <>
              <Alert tone="success">The link was copied when it was created. It stays available and refreshes each month. Creating a replacement revokes the previous link.</Alert>
              <Field label="Link to send">
                <Input value={profileLink.url} readOnly onFocus={(event) => event.currentTarget.select()} />
              </Field>
              <p className="text-xs leading-5 text-muted-foreground">The employee can add contact, payroll, bank, Zelle, and identity details through this secure link. Sensitive details and documents are encrypted before storage.</p>
            </>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={Boolean(verificationEmployee)}
        onClose={() => { if (!verificationBusy && !privateNoteBusy) setVerificationEmployee(null); }}
        title={verificationEmployee ? `Employee records · ${verificationEmployee.name}` : "Bank verification"}
        width="lg"
        footer={<Button variant="secondary" onClick={() => setVerificationEmployee(null)} disabled={verificationBusy || privateNoteBusy}>Close</Button>}
      >
        <div className="space-y-5">
          {verificationError && <Alert tone="error">{verificationError}</Alert>}
          {verificationBusy && <p className="text-xs text-muted-foreground">Loading employee records…</p>}
          <section className="space-y-3">
            <div>
              <h3 className="text-sm font-medium text-foreground">Bank verification</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Current status: {verificationEmployee?.bankVerification?.status === "VERIFIED" ? "Verified" : verificationEmployee?.bankVerification?.status === "PENDING_EMPLOYEE" ? "Waiting for employee" : "Not verified"}
                {verificationEmployee?.bankVerification?.sentAmountCents != null ? ` · Sent ${formatCents(verificationEmployee.bankVerification.sentAmountCents)}` : ""}
              </p>
            </div>
            <h3 className="text-sm font-medium text-foreground">Uploaded documents</h3>
            {(verificationEmployee?.documents ?? []).length > 0 ? (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {(verificationEmployee?.documents ?? []).map((document) => (
                  <li key={document.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <span className="min-w-0 flex-1 basis-40 break-all text-xs text-foreground">{document.type.replaceAll("_", " ")} · {document.fileName}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => downloadFile(`/api/employees/${verificationEmployee?.id}/documents/${document.id}`)}>Download</Button>
                    <Button type="button" size="sm" variant="secondary" disabled={privateNoteBusy || verificationBusy || privateNotes.some(note => note.content.endsWith(`[${document.id}]`))} onClick={() => {
                      if (window.confirm(`Confirm you reviewed ${document.fileName}?`)) void savePrivateNote(`Reviewed ${document.type} · ${document.fileName} [${document.id}]`);
                    }}>{privateNotes.some(note => note.content.endsWith(`[${document.id}]`)) ? "Reviewed" : "Mark reviewed"}</Button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-muted-foreground">No documents uploaded</p>}
            {!(verificationEmployee?.documents ?? []).some(doc => doc.type === "BANK_PROOF") && <Alert tone="warning">A bank verification document is required before the microdeposit check can start.</Alert>}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field label="Microdeposit sent ($3.00–$4.00)" className="flex-1">
                <Input inputMode="decimal" value={depositAmount} onChange={(event) => setDepositAmount(event.target.value)} placeholder="3.00" />
              </Field>
              <Button
                type="button"
                loading={verificationBusy}
                loadingLabel="Creating link…"
                disabled={!depositAmount.trim() || !(verificationEmployee?.documents ?? []).some((document) => document.type === "BANK_PROOF")}
                onClick={() => void startBankVerification()}
              >
                Create verification link
              </Button>
            </div>
            {verificationLink && (
              <Field label="Verification link">
                <Input value={verificationLink} readOnly onFocus={(event) => event.currentTarget.select()} />
              </Field>
            )}
          </section>
          <section className="space-y-3 border-t border-border pt-4">
            <div>
              <h3 className="text-sm font-medium text-foreground">Transcripts and review history</h3>
              <p className="mt-1 text-xs text-muted-foreground">Private records are encrypted before storage and visible to authorized employee managers.</p>
            </div>
            <Textarea value={privateNote} onChange={(event) => setPrivateNote(event.target.value)} maxLength={50_000} rows={4} placeholder="Paste the employee chat transcript or verification notes" />
            <div className="flex justify-end">
              <Button type="button" variant="secondary" loading={privateNoteBusy} loadingLabel="Saving transcript…" disabled={!privateNote.trim()} onClick={() => void savePrivateNote()}>Save transcript</Button>
            </div>
            {privateNotes.length > 0 && (
              <div className="max-h-64 space-y-3 overflow-y-auto rounded-lg border border-border p-3">
                {privateNotes.map((note) => (
                  <article key={note.id} className="space-y-1 border-b border-border pb-3 last:border-0 last:pb-0">
                    <p className="text-xs font-medium text-muted-foreground">{note.type === "CHAT_TRANSCRIPT" ? "Chat transcript" : "Note"} · {new Date(note.createdAt).toLocaleString()}</p>
                    <p className="whitespace-pre-wrap break-words text-xs leading-5 text-foreground">{note.content}</p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </Modal>
    </div>
  );
}

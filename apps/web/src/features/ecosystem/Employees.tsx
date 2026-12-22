import { EmployeeContactMatch } from "./employee-contact-match";
import { isLocalPreview } from "@/shared/lib/local-preview";
import { HiringBlocks, useHiring, useHiringAccess } from "./employee-hiring";
import {policyPath} from "./work-permissions";
import { RoleBadge } from "./employee-role-badge";
import type { components } from "@/shared/api/schema.gen";
import { employeeAPI, employeePage, enterpriseEmployeesPage, type EmployeeScope } from "./employee-scope";
import { employeesQuery, listEmployeeDirectory, type EmployeeDirectory, type EmployeeDirectoryPage, type EmployeeRow } from "./employee-directory";
import { initials, PersonCardHeader } from "@/shared/ui/person-card";
import { TableColumnMenu, useTableColumns } from '@/shared/ui/table-column-menu';
import { ListHeader } from '@/shared/ui/list-header';
import { ListPagination } from '@/shared/ui/list-pagination';
import { createContext, useContext, useEffect, useMemo, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Popover } from "@base-ui/react/popover";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCreateAtom, useSelector } from "@tanstack/react-store";
import {
  createColumnHelper,
  rowPaginationFeature,
  tableFeatures,
  useTable,
  type PaginationState,
} from "@tanstack/react-table";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  RefreshCw,
  Check,
  Eye,
  EyeOff,
  Mail,
  Phone,
  UserPlus,
  ZoomIn,
  Users,
} from "lucide-react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  api,
  canManage,
  type CreateEmployeeResult,
} from "@/shared/api/client";
import { formatPhone, normalizePhone } from "@/shared/lib/phone";
import { cn } from "@/shared/lib/utils";
import { Busy, ErrorMessage, InvitationLink } from "@/shared/ui/components";
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { AlertDialog, AlertDialogContent, AlertDialogFooter, AlertDialogTitle } from "@/shared/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/shared/ui/avatar";
import { Badge } from "@/shared/ui/badge";
import { Button, buttonVariants } from "@/shared/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/radio-group";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Skeleton } from "@/shared/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";
import { EmployeeTooltip } from "./employee-tooltip";
import { EmployeePersonalData } from "./employee-personal-data";
import { EmployeeRolePicker } from "./employee-role-picker";
import { EmployeeAssignments } from "./EmployeeAssignments";
import { refreshEmployeeAssignmentViews } from "./employee-assignment-queries";
import { EmployeeConfirmationSheet } from "./employee-confirmation-sheet";
import { EmployeeCardButton, employeeCardButtonSize, assignmentPencilClassName, employeeRemoveButtonClassName, EmployeeRemoveIcon } from "./employee-card-ui";

const tableFeatureSet = tableFeatures({ rowPaginationFeature });
const column = createColumnHelper<typeof tableFeatureSet, EmployeeRow>();
const emptyEmployees: EmployeeRow[] = [];


function EmployeeAvatar({
  employee,
  size,
  className,
}: {
  employee: EmployeeRow;
  size?: "lg";
  className?: string;
}) {
  return (
    <Avatar aria-hidden="true" size={size} className={className}>
      {employee.photo && <AvatarImage src={`data:image/jpeg;base64,${employee.photo}`} alt="" />}
      <AvatarFallback className="bg-primary/10 text-primary">
        {initials(employee.fullName)}
      </AvatarFallback>
    </Avatar>
  );
}

function EmployeePhotoPreview({ employee, tenant }: { employee: EmployeeRow; tenant: EmployeeScope }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const largePhoto = useQuery({
    queryKey: ["employee", tenant.id, employee.id, "photo-preview"],
    queryFn: ({ signal }) => api<components["schemas"]["EmployeePhotoPreview"]>(
      `${employeeAPI(tenant)}/${employee.id}/photo-preview`, { signal },
    ),
    enabled: open && tenant.version === "v2" && !!employee.photo,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const headerHeight = 56; // AppHeader (h-14)
  const bottomOffset = 60;
  useEffect(() => {
    if (!open) return;
    function closeAtHeader() {
      if (!trigger.current || !preview.current) return;
      // Use the unshifted position before the popover can stick to the header.
      const top = trigger.current.getBoundingClientRect().bottom + bottomOffset - preview.current.offsetHeight;
      if (top <= headerHeight + 2) setOpen(false); // Include the 2px ring.
    }
    document.addEventListener("scroll", closeAtHeader, true);
    return () => document.removeEventListener("scroll", closeAtHeader, true);
  }, [open]);

  const avatar = (
    <EmployeeAvatar
      employee={employee}
      size="lg"
      className={cn("data-[size=lg]:size-12", !employee.photo && "-m-1")}
    />
  );
  if (!employee.photo) return avatar;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        ref={trigger}
        aria-label={`Посмотреть фото: ${employee.fullName}`}
        className="group relative -m-1 shrink-0 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      >
        {avatar}
        <span className="absolute inset-0 grid place-items-center rounded-full bg-black/40 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <ZoomIn aria-hidden="true" className="size-4" />
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          alignOffset={-4}
          sideOffset={({ positioner }) => bottomOffset - positioner.height}
          collisionAvoidance={{ side: "shift", align: "shift" }}
          sticky
          collisionPadding={{ top: headerHeight + 2, right: 12, bottom: 12, left: 12 }}
          className="z-30"
        >
          <Popover.Popup
            ref={preview}
            aria-label={`Фото: ${employee.fullName}`}
            className="rounded-full bg-popover shadow-lg ring-2 ring-popover outline-none motion-safe:transition-[scale,opacity] motion-safe:duration-150 data-starting-style:scale-75 data-starting-style:opacity-0 data-ending-style:hidden"
          >
            <Popover.Close
              aria-label="Закрыть фото"
              className="block size-32 cursor-pointer sm:size-36 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={`data:image/jpeg;base64,${largePhoto.data?.photo || employee.photo}`}
                alt=""
                className="size-full rounded-full object-cover"
              />
            </Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function AccessState({ employee }: { employee: EmployeeRow }) {
  if (!employee.accessState) return null;
  let text = "Ожидает подключения";
  let variant: "default" | "secondary" | "destructive" | "outline" =
    "secondary";
  let className = "bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300";
  if (employee.accessState === "active") {
    text = "Подключён";
    variant = "secondary";
    className = "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300";
  } else if (employee.invitationState === "expired") {
    text = "Ссылка истекла";
    variant = "destructive";
    className = "";
  } else if (employee.invitationState === "revoked" || employee.invitationState === "declined") {
    text = employee.invitationState === "declined" ? "Приглашение отклонено" : "Приглашение отменено";
    variant = "secondary";
    className = "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300";
  } else if (employee.accessState === "error") {
    text = "Доступ не создан";
    variant = "destructive";
    className = "";
  }
  return (
    <Badge variant={variant} className={className}>
      {text}
    </Badge>
  );
}

function employeeCardPath(employee: EmployeeRow, page: string) {
  return `${employee.cardEnterpriseId ? enterpriseEmployeesPage(employee.cardEnterpriseId) : page}/${employee.id}`;
}

const employeeDirectoryPage = "/ecosystem/employees";
const EmployeeDirectoryQuery = createContext("");

function EmployeeListCardLink({ employee, page, ...props }: Omit<ComponentProps<typeof Link>, "to" | "state"> & {
  employee: EmployeeRow;
  page: string;
}) {
  const { search: directorySearch } = useLocation();
  const directoryQuery = useContext(EmployeeDirectoryQuery);
  return <Link {...props} to={employeeCardPath(employee, page)}
    state={employee.cardEnterpriseId ? { directorySearch, directoryQuery } : undefined} />;
}

function EmployeeEnterprises({ enterprises = [] }: { enterprises: EmployeeRow["enterprises"] }) {
  const firstNames = enterprises.slice(0, 2).map(enterprise => enterprise.name).join(", ");
  const remaining = enterprises.slice(2);
  return (
    <div className="whitespace-normal [overflow-wrap:anywhere]">
      {firstNames}
      {remaining.length > 0 && (
        <details>
          <summary className="cursor-pointer rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
            Ещё {remaining.length}
          </summary>
          <ul>{remaining.map(enterprise => <li key={enterprise.id}>{enterprise.name}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

const employeeColumns = (page: string, showEnterprise: boolean) => column.columns([
  column.accessor("fullName", {
    header: "Сотрудник",
    cell: ({ row }) => (
      <EmployeeListCardLink
        className="flex min-w-0 items-center gap-3 font-medium hover:text-primary"
        employee={row.original}
        page={page}
      >
        <EmployeeAvatar employee={row.original} />
        <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{row.original.fullName}</span>
      </EmployeeListCardLink>
    ),
  }),
  ...(showEnterprise ? [column.display({
    id: "enterprise",
    header: "Предприятия",
    cell: ({ row }) => <EmployeeEnterprises enterprises={row.original.enterprises} />,
  })] : []),
  column.accessor("phone", {
    header: "Телефон",
    cell: (info) => (
      <span className="block truncate text-muted-foreground">
        {info.getValue() ? formatPhone(String(info.getValue())) : "—"}
      </span>
    ),
  }),
  column.accessor("role", {
    header: "Роль",
    cell: ({ row }) => (row.original.enterprises?.length ?? 0) > 1 ? "—" : <RoleBadge role={row.original.role} />,
  }),
  column.display({
    id: "access",
    header: "Подключение",
    cell: ({ row }) => <AccessState employee={row.original} />,
  }),
  column.display({
    id: "open",
    header: "",
    cell: ({ row }) => (
      <EmployeeTooltip label="Открыть карточку">
      <EmployeeListCardLink
        className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        aria-label={`Открыть карточку ${row.original.fullName}`}
        employee={row.original}
        page={page}
      >
        <ArrowRight />
      </EmployeeListCardLink>
      </EmployeeTooltip>
    ),
  }),
]);

const employeeToggleColumns = [
  { id: "phone", label: "Телефон" },
  { id: "role", label: "Роль" },
  { id: "access", label: "Подключение" },
];

type EmployeesProps = (
  | { tenant: EmployeeScope; directory?: never }
  | { directory: EmployeeDirectory; tenant?: never }
) & { toolbar?: import("react").ReactNode };

export function Employees({ tenant, directory, toolbar }: EmployeesProps) {
  const page = tenant ? employeePage(tenant) : employeeDirectoryPage;
  const showEnterprise = !!directory;
  const { state, search: directorySearch } = useLocation();
  const savedQuery = showEnterprise && typeof state?.directoryQuery === "string" ? state.directoryQuery : "";
  const [search, setSearch] = useState(savedQuery);
  const [query, setQuery] = useState(savedQuery.trim());
  const [params, setParams] = useSearchParams();
  const selected = directory?.enterprises.find(enterprise => enterprise.id === params.get("enterprise"));
  const enterprises = selected ? [selected] : directory?.enterprises ?? [];
  const scope = directory
    ? ["employees", "directory", directory.subject, selected?.id ?? "", JSON.stringify(enterprises)]
    : ["employees", tenant.id];
  const subject = directory?.subject ?? tenant?.id;
  const employeeTableColumns = useMemo(
    () => employeeColumns(page, showEnterprise),
    [page, showEnterprise],
  );
  const columnSettings = useTableColumns("employees");
  const isColumnVisible = (id: string) =>
    !employeeToggleColumns.some(column => column.id === id && columnSettings.hidden.includes(id));
  const paginationAtom = useCreateAtom<PaginationState>({
    pageIndex: 0,
    pageSize: 25,
  });
  const pagination = useSelector(paginationAtom);
  useEffect(() => {
    setSearch(savedQuery);
    setQuery(savedQuery.trim());
    paginationAtom.set({ pageIndex: 0, pageSize: 25 });
  }, [subject, savedQuery, paginationAtom]);
  useEffect(() => {
    const timer = setTimeout(() => {
      const nextQuery = search.trim();
      if (nextQuery === query) return;
      setQuery(nextQuery);
      paginationAtom.set((previous) => ({ ...previous, pageIndex: 0 }));
    }, 250);
    return () => clearTimeout(timer);
  }, [search, query, paginationAtom]);
  const scrollViewport = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const pendingScroll = useRef<number | undefined>(undefined);
  const pageKey = (pageIndex: number) => JSON.stringify([...scope, query, pagination.pageSize, pageIndex]);
  function changePage(pageIndex: number) {
    scrollPositions.current.set(pageKey(pagination.pageIndex), scrollViewport.current?.scrollTop ?? 0);
    pendingScroll.current = scrollPositions.current.get(pageKey(pageIndex)) ?? scrollViewport.current?.scrollTop ?? 0;
    paginationAtom.set((previous) => ({ ...previous, pageIndex }));
  }
  const offset = pagination.pageIndex * pagination.pageSize;
  const result = useQuery<EmployeeDirectoryPage>({
    queryKey: [...scope, query, pagination.pageIndex, pagination.pageSize],
    placeholderData: (previous, previousQuery) =>
      previousQuery && scope.every((key, index) => previousQuery.queryKey[index] === key) &&
      previousQuery.queryKey.at(-1) === pagination.pageSize ? previous : undefined,
    queryFn: ({ signal }) => directory
      ? listEmployeeDirectory(selected?.id, query, pagination.pageSize, offset, signal)
      : employeesQuery(employeeAPI(tenant), query, pagination.pageSize, offset, signal),
  });
  const changeEnterprise = (id: string | null) => {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (id) next.set("enterprise", id);
      else next.delete("enterprise");
      return next;
    }, { replace: true });
    paginationAtom.set(previous => ({ ...previous, pageIndex: 0 }));
    pendingScroll.current = 0;
  };
  useLayoutEffect(() => {
    if (!result.data || result.isPlaceholderData || pendingScroll.current === undefined) return;
    scrollViewport.current?.scrollTo({ top: pendingScroll.current, behavior: "instant" });
    pendingScroll.current = undefined;
  }, [result.data, result.isPlaceholderData]);
  const items = result.data?.items ?? emptyEmployees;
  const table = useTable({
    features: tableFeatureSet,
    columns: employeeTableColumns,
    data: items,
    rowCount: result.data?.total ?? 0,
    atoms: { pagination: paginationAtom },
    manualPagination: true,
  });
  const total = result.data?.total ?? 0;
  const count = (query || selected) && result.data?.categoryTotal != null
    ? `Найдено сотрудников: ${total} из ${result.data.categoryTotal}`
    : `Всего сотрудников: ${total}`;
  const hiringAccess = useHiringAccess(directory?.subject, directory?.enterprises ?? []);
  const canCreate = !!tenant && (tenant.version === "v2" ? !!tenant.canHire : canManage(tenant.role)) && !tenant.archived;
  const directoryCreate = directory?.enterprises.filter(enterprise => hiringAccess.available.has(enterprise.id)) ?? [];
  const preferred = directoryCreate.find(item => item.id === selected?.id);
  const policyEnterprises = directory?.enterprises.filter(enterprise => canManage(enterprise.role)) ?? [];
  const tableActions = <div className="hidden md:block"><TableColumnMenu columns={employeeToggleColumns} {...columnSettings} /></div>;
  const filters = directory && (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Select value={selected?.id ?? ""} onValueChange={changeEnterprise}
        items={[{ value: "", label: "Все предприятия" }, ...directory.enterprises.map(({ id, name }) => ({ value: id, label: name }))]}>
        <SelectTrigger aria-label="Предприятие" size="sm" className="max-w-full sm:max-w-52">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">Все предприятия</SelectItem>
          {directory.enterprises.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
        </SelectContent>
      </Select>
      {tableActions}
    </div>
  );
  const pageCount = table.getPageCount();
  const headerScroll = useRef<HTMLDivElement>(null);
  const bodyScroll = useRef<HTMLDivElement>(null);
  const columns = (
    <colgroup>
      <col />
      {showEnterprise && <col className="w-[18%]" />}
      {isColumnVisible("phone") && <col className={showEnterprise ? "w-[18%]" : "w-[22%]"} />}
      {isColumnVisible("role") && <col className="w-[16%]" />}
      {isColumnVisible("access") && <col className={showEnterprise ? "w-[18%]" : "w-[22%]"} />}
      <col className="w-12" />
    </colgroup>
  );
  const headings = (hidden = false) => table.getHeaderGroups().map((group) => (
    <TableRow key={group.id}>
      {group.headers.filter(header => isColumnVisible(header.column.id)).map((header) => (
        <TableHead key={header.id} className={header.id === "open" ? "text-right" : ""}>
          {header.isPlaceholder ? null : <span className={hidden ? "sr-only" : undefined}><table.FlexRender header={header} /></span>}
        </TableHead>
      ))}
    </TableRow>
  ));
  return (
    <EmployeeDirectoryQuery.Provider value={search}>
    <ScrollArea
      className="h-[calc(100dvh-3.5rem)] min-h-0"
      contentClassName="mx-auto w-full max-w-[1440px] p-4"
      viewportProps={{ ref: scrollViewport, role: "region", "aria-label": "Прокрутка списка сотрудников" }}
    >
    <section data-employee-list className="space-y-4">
      {toolbar}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
            Сотрудники
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {tenant
              ? `Команда ${tenant.version === "v2" ? "предприятия" : "экосистемы"} «${tenant.name}»`
              : "Сотрудники доступных вам предприятий."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
        {(policyEnterprises.length>0 || tenant?.version==="v2" && canManage(tenant.role) && !tenant.archived) && <Link className={buttonVariants({variant:"outline"})} to={policyPath(tenant?.id ?? policyEnterprises.find(e=>e.id===selected?.id)?.id ?? policyEnterprises[0]?.id, "positions")}>Должности</Link>}
        {canCreate && (
          <Link className={buttonVariants()} to={`${page}/new`}>
            <UserPlus />
            Добавить сотрудника
          </Link>
        )}
        {!hiringAccess.loading && directoryCreate.length > 0 && <Link
          className={buttonVariants()}
          to={enterpriseEmployeesPage((preferred ?? directoryCreate[0]).id) + "/new"}
          state={{ directorySearch, directoryQuery: search, chooseEnterprise: !preferred && directoryCreate.length > 1 }}
        ><UserPlus /> Добавить сотрудника</Link>}</div>
      </div>
      <Card size="sm" className="gap-0 overflow-visible pt-0">
        <div className="sticky top-0 z-20 rounded-t-xl bg-card pt-(--card-spacing)">
        <ListHeader title="Список сотрудников"
          description={result.data && (showEnterprise || tenant?.version === "v2" || total) ? count : "Поиск и управление командой"}
          search={search} searchLabel="Поиск сотрудников" placeholder="ФИО, email или телефон"
          onSearchChange={setSearch}
          filters={filters || undefined}
          tableActions={tableActions} />
        {items.length > 0 && (
          <div ref={headerScroll} onScroll={(event) => {
            if (bodyScroll.current) bodyScroll.current.scrollLeft = event.currentTarget.scrollLeft;
          }} className="hidden overflow-x-auto md:block [&>[data-slot=table-container]]:overflow-visible [scrollbar-width:none]">
            <Table aria-hidden="true" className={cn("table-fixed", showEnterprise ? "min-w-[900px]" : "min-w-[800px]")}>
              {columns}
              <TableHeader>{headings()}</TableHeader>
            </Table>
          </div>
        )}
        </div>
        <CardContent className="p-0" aria-busy={result.isFetching}>
          {result.error && <div className="space-y-2 p-4">
            <ErrorMessage error={result.error} />
            <Button type="button" variant="outline" size="sm" onClick={() => void result.refetch()}>Повторить</Button>
          </div>}
          {result.isPending ? (
            <EmployeeListSkeleton />
          ) : items.length === 0 ? (
            !result.error && <EmptyEmployees page={page} search={query} canCreate={canCreate} />
          ) : (
            <>
              <div ref={bodyScroll} onScroll={(event) => {
                if (headerScroll.current) headerScroll.current.scrollLeft = event.currentTarget.scrollLeft;
              }} className="hidden overflow-x-auto md:block [&>[data-slot=table-container]]:overflow-visible">
                <Table className={cn("table-fixed", showEnterprise ? "min-w-[900px]" : "min-w-[800px]")}>
                  {columns}
                  <TableHeader className="h-0 [&_th]:h-0 [&_th]:p-0 [&_tr]:border-0">{headings(true)}</TableHeader>
                  <TableBody>
                    {table.getRowModel().rows.map((row) => (
                      <TableRow key={row.id} className="h-12">
                        {row.getAllCells().filter(cell => isColumnVisible(cell.column.id)).map((cell) => (
                          <TableCell
                            key={cell.id}
                            className={cn("py-1.5", cell.column.id === "open" && "text-right")}
                          >
                            <table.FlexRender cell={cell} />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="grid gap-3 p-(--card-spacing) md:hidden">
                {items.map((employee) => (
                  <MobileEmployee
                    key={`${employee.cardEnterpriseId ?? ""}:${employee.id}`}
                    employee={employee}
                    page={page}
                  />
                ))}
              </div>
            </>
          )}
        </CardContent>
        {result.data && result.data.items.length > 0 && (
          <ListPagination
            pageIndex={pagination.pageIndex}
            pageSize={pagination.pageSize}
            pageCount={pageCount}
            fetching={result.isFetching}
            pageSizeLabel="Количество сотрудников на странице"
            onPageChange={changePage}
            onPageSizeChange={size => table.setPageSize(size)}
          />
        )}
      </Card>
    </section>
    </ScrollArea>
    </EmployeeDirectoryQuery.Provider>
  );
}

function EmployeeListSkeleton() {
  return (
    <div
      role="status"
      aria-label="Загрузка сотрудников"
      className="space-y-3 p-4"
    >
      <Skeleton className="h-10 w-full" />
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex h-12 items-center gap-3">
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="h-4 w-1/4" />
          <Skeleton className="ml-auto h-4 w-1/5" />
          <Skeleton className="h-5 w-24" />
        </div>
      ))}
    </div>
  );
}

function EmptyEmployees({
  page,
  search,
  canCreate,
}: {
  page: string;
  search: string;
  canCreate: boolean;
}) {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center px-4 py-10 text-center">
      <span className="mb-4 rounded-xl bg-muted p-3">
        <Users className="size-7 text-muted-foreground" />
      </span>
      <h3 className="font-medium">
        {search ? "Ничего не найдено" : "Пока нет сотрудников"}
      </h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        {search
          ? "Измените поисковый запрос или очистите поле."
          : "Добавьте первого сотрудника в вашу команду."}
      </p>
      {!search && canCreate && (
        <Link
          className={buttonVariants({ className: "mt-5" })}
          to={`${page}/new`}
        >
          <UserPlus />
          Добавить сотрудника
        </Link>
      )}
    </div>
  );
}

function MobileEmployee({ employee, page }: {
  employee: EmployeeRow;
  page: string;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex min-w-0 items-center gap-3">
          <EmployeeAvatar employee={employee} size="lg" />
          <div className="min-w-0">
            <CardTitle className="truncate">{employee.fullName}</CardTitle>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {(employee.enterprises?.length ?? 0) <= 1 && <RoleBadge role={employee.role} />}
              <AccessState employee={employee} />
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {employee.enterprises && <EmployeeEnterprises enterprises={employee.enterprises} />}
        {employee.phone && <a
          href={`tel:${employee.phone}`}
          className="flex items-center gap-2 text-muted-foreground hover:text-foreground"
        >
          <Phone className="size-4" />
          {formatPhone(employee.phone)}
        </a>}
        {employee.email && <a
          href={`mailto:${employee.email}`}
          className="flex min-w-0 items-center gap-2 text-muted-foreground hover:text-foreground"
        >
          <Mail className="size-4 shrink-0" />
          <span className="truncate">{employee.email}</span>
        </a>}
      </CardContent>
      <CardFooter>
        <EmployeeListCardLink
          className={buttonVariants({
            variant: "outline",
            className: "w-full",
          })}
          employee={employee}
          page={page}
        >
          Открыть карточку
          <ArrowRight />
        </EmployeeListCardLink>
      </CardFooter>
    </Card>
  );
}

const employeeSchema = z
  .object({
    lastName: z
      .string()
      .trim()
      .min(1, "Укажите фамилию")
      .max(200, "Не больше 200 символов"),
    firstName: z
      .string()
      .trim()
      .min(1, "Укажите имя")
      .max(200, "Не больше 200 символов"),
    middleName: z.string().trim().max(200, "Не больше 200 символов"),
    phone: z
      .string()
      .transform(normalizePhone)
      .pipe(z.string().regex(/^\+7\d{10}$/, "Формат номера: +7 (999) 000-00-00")),
    email: z.string().trim().email("Укажите корректный email").max(254),
    role: z.enum(["user", "admin"]),
    mode: z.enum(["invite", "password"]),
    password: z.string().max(256, "Не больше 256 символов"),
  })
  .superRefine((input, ctx) => {
    if (input.mode === "password" && input.password.length < 8)
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: "Не меньше 8 символов",
      });
  });
type EmployeeFields = z.infer<typeof employeeSchema>;

function useInvitationCopy(url?: string) {
  const [linkCopied, setLinkCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const revision = useRef(0);
  const ownWrite = useRef(false);
  const writeTimeout = useRef<number | undefined>(undefined);
  useEffect(() => {
    setLinkCopied(false);
    setCopyError(false);
    if (!url) return;
    const clipboard = navigator.clipboard;
    const supportsChange = clipboard && "onclipboardchange" in clipboard;
    async function checkClipboard(changed: boolean) {
      const current = revision.current;
      let matches: boolean | undefined;
      try {
        const permission = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
        if (permission.state === "granted" && document.hasFocus()) {
          matches = await clipboard.readText() === url;
        }
      } catch {
        // Lack of read access does not invalidate a successful write.
      }
      if (current !== revision.current) return;
      if (matches !== undefined) setLinkCopied(matches);
      else if (changed) setLinkCopied(false);
    }
    const check = () => void checkClipboard(false);
    const changed = () => {
      // Chrome also reports our own write, sometimes after writeText resolves.
      if (ownWrite.current) {
        ownWrite.current = false;
        return;
      }
      revision.current++;
      void checkClipboard(true);
    };
    check();
    window.addEventListener("focus", check);
    if (supportsChange) clipboard.addEventListener("clipboardchange", changed);
    else {
      document.addEventListener("copy", changed);
      document.addEventListener("cut", changed);
    }
    const interval = supportsChange ? undefined : window.setInterval(check, 1000);
    return () => {
      revision.current++;
      ownWrite.current = false;
      window.clearTimeout(writeTimeout.current);
      window.clearInterval(interval);
      window.removeEventListener("focus", check);
      clipboard?.removeEventListener("clipboardchange", changed);
      document.removeEventListener("copy", changed);
      document.removeEventListener("cut", changed);
    };
  }, [url]);
  async function copyLink() {
    if (!url) return;
    const current = ++revision.current;
    window.clearTimeout(writeTimeout.current);
    ownWrite.current = !!navigator.clipboard && "onclipboardchange" in navigator.clipboard;
    try {
      await navigator.clipboard.writeText(url);
      if (current !== revision.current) return;
      setLinkCopied(true);
      setCopyError(false);
      writeTimeout.current = window.setTimeout(() => { ownWrite.current = false; }, 500);
    } catch {
      if (current !== revision.current) return;
      ownWrite.current = false;
      setCopyError(true);
    }
  }
  return { linkCopied, copyError, copyLink };
}

function InvitationCopyButton({ linkCopied, copyLink, tooltipSide }: ReturnType<typeof useInvitationCopy> & { tooltipSide?: "right" | "bottom" }) {
  const label = linkCopied ? "Скопировано" : "Копировать ссылку";
  return (
    <EmployeeCardButton type="button" variant="ghost" className={assignmentPencilClassName + " px-0"} aria-label={label} title={label} tooltipSide={tooltipSide} onClick={copyLink}>
      {linkCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </EmployeeCardButton>
  );
}

function formatEmployeePhoneInput(value: string) {
  const digits = value.replace(/[^0-9]/g, "");
  const hasPrefix = value.trimStart().startsWith("+7") || (digits.length === 11 && /^[78]/.test(digits));
  const nationalNumber = hasPrefix ? digits.slice(1) : digits;
  return formatPhone("+7" + nationalNumber.slice(0, 10));
}

export function CreateEmployee({
  tenant,
  onDirty,
}: {
  tenant: EmployeeScope;
  onDirty: (value: boolean) => void;
}) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const fromDirectory = tenant.version === "v2" && typeof state?.directorySearch === "string";
  const back = fromDirectory ? { pathname: employeeDirectoryPage, search: state.directorySearch } : employeePage(tenant);
  const returnState = fromDirectory ? { directorySearch: state.directorySearch, directoryQuery: state.directoryQuery } : undefined;
  const client = useQueryClient();
  const key = useRef(crypto.randomUUID());
  const [showPassword, setShowPassword] = useState(false);
  const [result, setResult] = useState<CreateEmployeeResult>();
  const confirmationTitle = useRef<HTMLHeadingElement>(null);
  const invitationCopy = useInvitationCopy(result?.invitationUrl);
  const form = useForm<EmployeeFields>({
    resolver: zodResolver(employeeSchema),
    defaultValues: {
      lastName: "",
      firstName: "",
      middleName: "",
      phone: "+7",
      email: "",
      role: "user",
      mode: "invite",
      password: "",
    },
  });
  const mode = form.watch("mode");
  const hiring = useHiring(tenant, fromDirectory && state.chooseEnterprise === true, mode === "invite");
  const page = employeePage(hiring.target);
  const dirty = form.formState.isDirty || hiring.dirty;
  useEffect(() => {
    onDirty(dirty && !result);
    return () => onDirty(false);
  }, [dirty, result, onDirty]);
  const mutation = useMutation({
    mutationFn: (input: EmployeeFields) =>
      api<CreateEmployeeResult>(`${employeeAPI(hiring.target)}`, {
        method: "POST",
        headers: { "Idempotency-Key": key.current },
        body: JSON.stringify({
          ...input,
          ...hiring.payload,
          password: input.mode === "password" ? input.password : undefined,
        }),
      }),
    onSuccess: async (data) => {
      form.reset();
      onDirty(false);
      if (tenant.version === "v2") await refreshEmployeeAssignmentViews(client, ...hiring.visible);
      else await Promise.all([
        client.invalidateQueries({ queryKey: ["employees", tenant.id] }),
        client.invalidateQueries({ queryKey: ["employees", "directory"] }),
      ]);
      if (data.invitationUrl) setResult(data);
      else navigate(`${page}/${data.employee.id}`, { state: returnState });
    },
  });
  if (tenant.version !== "v2" && (!canManage(tenant.role) || tenant.archived))
    return (
      <ErrorMessage
        error={
          new Error("Создание сотрудников доступно владельцу и администратору.")
        }
      />
    );
  const errors = form.formState.errors;
  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <div>
        <Link
          className={cn(buttonVariants({ variant: "ghost", size: "default" }), employeeCardButtonSize)}
          to={back} state={returnState}
        >
          <ArrowLeft data-icon="inline-start" />
          Список сотрудников
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight md:text-3xl">
          Новый сотрудник
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Добавьте человека в команду и выберите его доступ.
        </p>
      </div>
      <form
        className="space-y-5"
        onSubmit={form.handleSubmit((values) => { if (!hiring.disabled && !mutation.isPending) mutation.mutate(values); })}
        noValidate
      >
        <Card className="gap-2">
          <CardHeader>
            <CardTitle>Способ подключения</CardTitle>
            <CardDescription>
              Пригласите сотрудника или создайте ему аккаунт с паролем.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Controller
              control={form.control}
              name="mode"
              render={({ field }) => (
                <FieldSet>
                  <FieldLegend className="sr-only">
                    Способ подключения
                  </FieldLegend>
                  <RadioGroup
                    value={field.value}
                    onValueChange={(value) => {
                      if (value === "invite") {
                        form.resetField("password");
                        setShowPassword(false);
                      }
                      hiring.switchMode(value === "invite");
                      field.onChange(value);
                    }}
                    className="grid gap-x-4 gap-y-3 sm:grid-cols-2"
                  >
                    <ChoiceRadio
                      value="invite"
                      title="Пригласить ссылкой"
                      description="Сотрудник сам зарегистрируется или войдёт в существующий аккаунт."
                    />
                    <ChoiceRadio
                      value="password"
                      title="Задать пароль"
                      description="Создать новый аккаунт и передать пароль сотруднику."
                    />
                  </RadioGroup>
                </FieldSet>
              )}
            />
            {mode === "password" && (
              <FormField
                label="Пароль *"
                id="password"
                error={errors.password?.message}
                className="[&_[data-slot=field-label]]:sr-only [&_[data-slot=field-description]]:text-sm [&_[data-slot=field-description]]:leading-normal [&_[data-slot=field-description]]:font-normal [&_[data-slot=field-description]]:italic"
                description="* Минимум 8 символов. Обязательной смены при первом входе нет."
              >
                <div className="relative">
                  <Input
                    id="password"
                    placeholder="Задайте пароль"
                    required
                    className="h-8 px-2 py-0 pr-9 text-sm font-medium placeholder:font-normal placeholder:text-muted-foreground/80 focus-visible:ring-2"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    aria-invalid={!!errors.password}
                    {...form.register("password")}
                  />
                  <EmployeeTooltip label={showPassword ? "Скрыть пароль" : "Показать пароль"}><Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="absolute top-1 right-1 size-6"
                    aria-label={
                      showPassword ? "Скрыть пароль" : "Показать пароль"
                    }
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </Button></EmployeeTooltip>
                </div>
              </FormField>
            )}
          </CardContent>
        </Card>
        <Card className="gap-2">
          <CardHeader className="flex min-h-6 items-center">
            <CardTitle>Личные данные</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-x-4 gap-y-2 sm:grid-cols-2 [&>[data-slot=field]]:gap-1 [&_[data-slot=field-label]]:font-normal [&_[data-slot=field-label]]:leading-5 [&_[data-slot=field-label]]:text-muted-foreground">
              <FormField
                className="sm:col-start-1 sm:row-start-1"
                label="Фамилия *"
                id="lastName"
                error={errors.lastName?.message}
              >
                <Input
                  id="lastName"
                  className="h-8 px-2 py-0 text-sm font-medium focus-visible:ring-2"
                  autoComplete="family-name"
                  aria-invalid={!!errors.lastName}
                  {...form.register("lastName")}
                />
              </FormField>
              <FormField
                className="sm:col-start-1 sm:row-start-2"
                label="Имя *"
                id="firstName"
                error={errors.firstName?.message}
              >
                <Input
                  id="firstName"
                  className="h-8 px-2 py-0 text-sm font-medium focus-visible:ring-2"
                  autoComplete="given-name"
                  aria-invalid={!!errors.firstName}
                  {...form.register("firstName")}
                />
              </FormField>
              <FormField
                className="sm:col-start-1 sm:row-start-3"
                label="Отчество (необязательно)"
                id="middleName"
                error={errors.middleName?.message}
              >
                <Input
                  id="middleName"
                  className="h-8 px-2 py-0 text-sm font-medium focus-visible:ring-2"
                  autoComplete="additional-name"
                  aria-invalid={!!errors.middleName}
                  {...form.register("middleName")}
                />
              </FormField>
              <FormField
                className="sm:col-start-2 sm:row-start-1"
                label="Телефон *"
                id="phone"
                error={errors.phone?.message}
              >
                <Input
                  id="phone"
                  className="h-8 px-2 py-0 text-sm font-medium focus-visible:ring-2"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  placeholder="+7"
                  aria-invalid={!!errors.phone}
                  {...form.register("phone", {
                    onChange: (event) => {
                      const input = event.nativeEvent as InputEvent;
                      if (!input.inputType?.startsWith("delete") && event.target.value !== "+") {
                        const inserted = input.data ?? "";
                        const fullNumber = /^[78]\d{10}$/.test(inserted.replace(/\D/g, ""));
                        form.setValue("phone", formatEmployeePhoneInput(fullNumber ? inserted : event.target.value), {
                          shouldDirty: true,
                        });
                      }
                      if (form.getFieldState("phone").isTouched || form.formState.isSubmitted) {
                        void form.trigger("phone");
                      }
                    },
                    onBlur: (event) =>
                      form.setValue("phone", formatEmployeePhoneInput(event.target.value), {
                        // При отправке проверяем всю форму сразу, чтобы подсказка не сдвинула кнопку во время клика.
                        shouldValidate: !(event.relatedTarget instanceof HTMLButtonElement && event.relatedTarget.type === "submit"),
                        shouldDirty: true,
                      }),
                  })}
                />
              </FormField>
              <FormField
                className="sm:col-start-2 sm:row-start-2"
                label="Email *"
                id="email"
                error={errors.email?.message}
              >
                <Input
                  id="email"
                  className="h-8 px-2 py-0 text-sm font-medium focus-visible:ring-2"
                  type="email"
                  autoComplete="email"
                  aria-invalid={!!errors.email}
                  {...form.register("email")}
                />
              </FormField>
              {tenant.version !== "v2" && (
                <Controller control={form.control} name="role" render={({ field }) => (
                  <Field className="sm:col-start-2 sm:row-start-3">
                    <FieldLabel htmlFor="new-employee-role">Роль в экосистеме</FieldLabel>
                    <EmployeeRolePicker id="new-employee-role" value={field.value} onValueChange={field.onChange}
                      onBlur={field.onBlur} inputRef={field.ref} />
                  </Field>
                )} />
              )}
            </FieldGroup>
          </CardContent>
        </Card>
        {tenant.version === "v2" && <>
          {hiring.valid && <EmployeeContactMatch tenant={hiring.target} phone={form.watch("phone")} email={form.watch("email")} />}
          <HiringBlocks hiring={hiring} name={form.watch(["lastName", "firstName", "middleName"]).filter(Boolean).join(" ")}/>
        </>}
        <ErrorMessage error={mutation.error} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Link
            className={cn(buttonVariants({ variant: "outline" }))}
            to={back} state={returnState}
          >
            Отмена
          </Link>
          <Button disabled={mutation.isPending || hiring.disabled} type="submit">
            {mutation.isPending ? "Создаём…" : "Создать сотрудника"}
          </Button>
        </div>
      </form>
      {result?.invitationUrl && (
        <AlertDialog open onOpenChange={(open) => { if (!open) navigate(back, { state: returnState }); }}>
          <AlertDialogContent initialFocus={confirmationTitle} onBackdropClick={() => navigate(back, { state: returnState })} className="w-[calc(100%-2rem)] min-w-0 max-h-[calc(100dvh-2rem)] overflow-y-auto [&>*]:min-w-0">
            <div className="relative flex min-h-6 items-center justify-center px-7">
              <AlertDialogTitle ref={confirmationTitle} tabIndex={-1} className="text-center leading-6 outline-none">Сотрудник создан</AlertDialogTitle>
              <div className="absolute right-0"><InvitationCopyButton {...invitationCopy} /></div>
            </div>
            <InvitationLink url={result.invitationUrl} variant="inline" hideActions />
            {invitationCopy.copyError && <p className="text-sm text-destructive" role="alert">Выделите и скопируйте ссылку вручную.</p>}
            <AlertDialogFooter className="grid grid-cols-1 sm:grid-cols-2">
              <Link className={cn(buttonVariants({ variant: "outline" }), employeeCardButtonSize, "h-auto min-h-8 min-w-0 whitespace-normal py-1 w-full")} to={`${page}/${result.employee.id}`} state={returnState}>
                Карточка сотрудника
              </Link>
              <Link className={cn(buttonVariants({ variant: "outline" }), employeeCardButtonSize, "h-auto min-h-8 min-w-0 whitespace-normal py-1 w-full")} to={back} state={returnState}>
                Список сотрудников
              </Link>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}

function FormField({
  label,
  id,
  error,
  description,
  className,
  children,
}: {
  label: string;
  id: string;
  error?: string;
  description?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Field className={className} data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {description && <FieldDescription>{description}</FieldDescription>}
      <FieldError>{error}</FieldError>
    </Field>
  );
}
function ChoiceRadio({
  value,
  title,
  description,
}: {
  value: string;
  title: string;
  description: string;
}) {
  return (
    <FieldLabel>
      <Field orientation="horizontal">
        <RadioGroupItem value={value} />
        <FieldContent>
          <FieldTitle>{title}</FieldTitle>
          <FieldDescription>{description}</FieldDescription>
        </FieldContent>
      </Field>
    </FieldLabel>
  );
}

export function EmployeeCard({
  tenant,
  id,
  onDirty,
}: {
  tenant: EmployeeScope;
  id: string;
  onDirty: (value: boolean) => void;
}) {
  const { state } = useLocation();
  const directorySearch = state?.directorySearch;
  const defaultList = tenant.role === "user" && tenant.version === "v2" ? employeeDirectoryPage : employeePage(tenant);
  const listLocation = tenant.version === "v2" && typeof directorySearch === "string"
    ? { pathname: employeeDirectoryPage, search: directorySearch }
    : defaultList;
  const mayManage = (tenant.version === "v2" ? !!tenant.canHire : canManage(tenant.role)) && !tenant.archived;
  const [personalDirty, setPersonalDirty] = useState(false);
  const [assignmentDirty, setAssignmentDirty] = useState(false);
  useEffect(() => {
    onDirty(personalDirty || assignmentDirty);
    return () => onDirty(false);
  }, [personalDirty, assignmentDirty, onDirty]);
  const client = useQueryClient();
  const [role, setRole] = useState<"user" | "admin">("user");
  const [confirm, setConfirm] = useState<"renew" | "revoke" | null>(null);
  const renewing = confirm === "renew";
  const renewalKey = useRef("");
  const query = useQuery({
    queryKey: ["employee", tenant.id, id],
    queryFn: () =>
      api<EmployeeRow & { places?: components["schemas"]["WorkPlace"][] }>(`${employeeAPI(tenant)}/${id}`),
    refetchInterval: ({ state }) =>
      mayManage && tenant.version === "v2" && state.data?.accessState === "pending" &&
        (state.data.invitationState === "pending" || state.data.invitationState === "awaiting_source") ? 5_000 : false,
  });
  const place = query.data?.places?.find(p => p.enterpriseId === tenant.id && p.employeeId === id);
  const period = place?.period?.state === "open" ? place.period.id : undefined;
  const periodQuery = period ? "?periodId=" + encodeURIComponent(period) : "";
  const invitationPath = employeeAPI(tenant) + "/" + id + "/invitation";
  const invitationKey = ["employee-invitation", tenant.id, id, period];
  const invitation = useQuery({
    queryKey: invitationKey,
    queryFn: () => api<{ invitationUrl: string; expiresAt?: string }>(
      invitationPath + "/refresh" + periodQuery,
      { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() } },
    ),
    enabled: mayManage && query.data?.role !== "owner" &&
      query.data?.accessState !== "active" &&
      (query.data?.invitationState === "pending" || query.data?.invitationState === "expired"),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: (q) => {
      if (q.state.error) return false;
      const expiresAt = q.state.data?.expiresAt;
      return expiresAt
        ? Math.min(60_000, Math.max(1000, Date.parse(expiresAt) - Date.now() + 100))
        : false;
    },
  });
  const invitationCopy = useInvitationCopy(invitation.error ? undefined : invitation.data?.invitationUrl);
  useEffect(() => {
    if (invitation.data && query.data?.invitationState === "expired") {
      void client.invalidateQueries({ queryKey: ["employee", tenant.id, id] });
      void client.invalidateQueries({ queryKey: ["employees", tenant.id] });
      void client.invalidateQueries({ queryKey: ["employees", "directory"] });
    }
  }, [invitation.data, query.data?.invitationState, client, tenant.id, id]);
  useEffect(() => {
    if (query.data?.role && query.data.role !== "owner") setRole(query.data.role);
  }, [query.data]);
  const update = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["employee", tenant.id, id] }),
      client.invalidateQueries({ queryKey: ["employees", tenant.id] }),
      client.invalidateQueries({ queryKey: ["employees", "directory"] }),
      client.invalidateQueries({ queryKey: ["session"] }),
    ]);
  };
  const correction = useMutation({
    mutationFn: (changes: components["schemas"]["WorkCorrection"]) =>
      api<components["schemas"]["WorkCorrected"]>(employeeAPI(tenant)+"/"+id, {
        method:"PATCH", headers:{"Idempotency-Key":crypto.randomUUID()}, body:JSON.stringify(changes),
      }),
    onSuccess: async data => {
      if(data.invitationReplaced) {
        await client.cancelQueries({queryKey:invitationKey});
        client.setQueryData(invitationKey,{invitationUrl:data.invitationUrl});
        await client.invalidateQueries({queryKey:invitationKey});
      }
      await update();
    },
  });
  const roleMutation = useMutation({
    mutationFn: () =>
      api<void>(`${employeeAPI(tenant)}/${id}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      }),
    onSuccess: async () => {
      await update();
    },
  });
  const invite = useMutation({
    mutationFn: ({ key }: { key: string; renew: boolean }) =>
      api<{ invitationUrl: string; expiresAt?: string }>(
        invitationPath + periodQuery,
        { method: "POST", headers: { "Idempotency-Key": key } },
      ),
    onSuccess: async (data, action) => {
      await client.cancelQueries({ queryKey: invitationKey });
      client.setQueryData(invitationKey, data);
      if (action.renew) setConfirm(null);
      await update();
    },
  });
  const revoke = useMutation({
    mutationFn: () =>
      api<void>(invitationPath + periodQuery, {
        method: "DELETE", headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
    onSuccess: async () => {
      setConfirm(null);
      client.removeQueries({ queryKey: ["employee-invitation", tenant.id, id] });
      await update();
    },
  });
  if (query.isPending) return <Busy />;
  if (query.error) return <ErrorMessage error={query.error} />;
  const employee = query.data!;
  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <Link
        className={cn(buttonVariants({ variant: "ghost", size: "default" }), employeeCardButtonSize)}
        to={listLocation}
        state={typeof listLocation === "object" ? { directoryQuery: state?.directoryQuery } : undefined}
      >
        <ArrowLeft data-icon="inline-start" />
        Список сотрудников
      </Link>
      <div className="employee-profile space-y-3">
        <PersonCardHeader className="py-3" name={employee.fullName} avatar={
          <EmployeePhotoPreview employee={employee} tenant={tenant} />
        }>
          <div className="flex flex-wrap items-center gap-2">
            {tenant.version !== "v2" && <RoleBadge role={employee.role} />}
            <AccessState employee={employee} />
          </div>
        </PersonCardHeader>
        <EmployeePersonalData key={employee.id+":"+period+":"+employee.accessState} employee={employee}
          preview={tenant.version !== "v2" && isLocalPreview}
          onDirty={setPersonalDirty}
          onCorrect={mayManage && period && employee.accessState==="pending" && employee.invitationState!=="awaiting_source" ?
            async changes => {
              await correction.mutateAsync({...changes,periodId:period,phone:changes.phone===undefined ? undefined : normalizePhone(changes.phone)});
            } : undefined}
          roleDirty={tenant.version !== "v2" && mayManage && employee.role !== "owner" && role !== employee.role}
          saving={roleMutation.isPending || correction.isPending}
          onSaveRole={() => roleMutation.mutateAsync()}
          onCancelRole={() => {
            if (employee.role && employee.role !== "owner") setRole(employee.role);
            roleMutation.reset();
            correction.reset();
          }}
        >
          {tenant.version !== "v2" && (
            <>
              {mayManage && employee.role !== "owner" ? (
                <div className="flex flex-col items-start gap-2">
                  <Field className="w-full">
                    <EmployeeRolePicker
                      id="employee-role"
                      disabled={roleMutation.isPending}
                      value={role}
                      onValueChange={setRole}
                    />
                  </Field>
                </div>
              ) : employee.role === "owner" ? (
                <Alert className="border-0 p-0">
                  <AlertTitle>Защищённая роль</AlertTitle>
                  <AlertDescription>
                    Роль владельца экосистемы нельзя изменить.
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-sm text-muted-foreground">
                  У вас нет прав для изменения роли сотрудника.
                </p>
              )}
              <ErrorMessage error={roleMutation.error} className="mt-2" />
            </>
          )}
        </EmployeePersonalData>
        <ErrorMessage error={correction.error}/>
        <EmployeeAssignments name={employee.fullName} places={tenant.version === "v2" ? employee.places : undefined} tenant={tenant} id={id} onDirty={setAssignmentDirty} />
        {employee.accessState && <Card role="region" aria-labelledby="employee-connection-title" className="gap-2">
          <CardHeader>
            <CardTitle>
              <h2 id="employee-connection-title">Подключение сотрудника</h2>
            </CardTitle>
            {mayManage && employee.role !== "owner" && employee.accessState !== "active" && (employee.invitationState === "pending" || employee.invitationState === "expired") && (
              <CardAction className="row-span-1 flex h-0 items-center self-center gap-px">
                {!invitation.error && invitation.data && <InvitationCopyButton {...invitationCopy} tooltipSide="bottom" />}
                {!invitation.error && invitation.data && (
                  <EmployeeCardButton
                    type="button" variant="ghost" className={assignmentPencilClassName + " px-0"}
                    aria-label="Обновить ссылку" title="Обновить ссылку" tooltipSide="bottom"
                    disabled={invite.isPending}
                    onClick={() => {
                      renewalKey.current = crypto.randomUUID();
                      invite.reset();
                      setConfirm("renew");
                    }}
                  >
                    <RefreshCw aria-hidden="true" />
                  </EmployeeCardButton>
                )}
                <EmployeeCardButton variant="ghost" className={employeeRemoveButtonClassName} aria-label="Отменить приглашение" title="Отменить приглашение" tooltipSide="bottom" onClick={() => { revoke.reset(); setConfirm("revoke"); }}>
                  <EmployeeRemoveIcon />
                </EmployeeCardButton>
              </CardAction>
            )}
            {mayManage && employee.role !== "owner" && employee.accessState !== "active" && employee.invitationState !== "pending" && employee.invitationState !== "expired" && employee.invitationState !== "awaiting_source" && (
              <CardAction className="row-span-1 flex h-0 items-center self-center">
                <EmployeeCardButton variant="outline" className="h-6 gap-1 px-2 text-xs" disabled={invite.isPending} onClick={() => invite.mutate({ key: crypto.randomUUID(), renew: false })}>
                  {invite.isPending ? "Готовим…" : "Пригласить"}
                </EmployeeCardButton>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="space-y-2">
            {mayManage &&
            employee.role !== "owner" &&
            employee.accessState !== "active" ? (
              <>
                {employee.invitationState === "pending" || employee.invitationState === "expired" ? (
                  invitation.isPending ? (
                    <Busy text="Загрузка ссылки…" />
                  ) : invitation.error ? (
                    <div className="space-y-3">
                      <ErrorMessage error={invitation.error} />
                      <EmployeeCardButton variant="outline" onClick={() => invitation.refetch()}>
                        Повторить загрузку
                      </EmployeeCardButton>
                    </div>
                  ) : invitation.data ? (
                    <InvitationLink
                      url={invitation.data.invitationUrl}
                      variant="inline"
                      expiresAt={invitation.data.expiresAt}
                      showTitle={false}
                      standardButton
                      buttonClassName={employeeCardButtonSize}
                      hideActions
                    />
                  ) : null
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {employee.invitationState === "expired"
                      ? "Срок приглашения истёк."
                      : employee.invitationState === "declined"
                        ? "Сотрудник отклонил приглашение."
                      : employee.invitationState === "revoked"
                        ? "Приглашение отменено."
                        : employee.invitationState === "awaiting_source"
                          ? "Сотрудник подключится по приглашению из исходной карточки."
                          : "Приглашение ещё не создано."}
                  </p>
                )}
                {!invitation.error && invitation.data && employee.invitationState === "pending" && (
                  (correction.data?.invitationReplaced && correction.data.invitationUrl === invitation.data.invitationUrl) ||
                  (invite.variables?.renew && invite.data?.invitationUrl === invitation.data.invitationUrl)
                ) && (
                  <Alert role="status" className="border-0 bg-[#fff3e5] px-3 py-2.5 text-[#a34409] dark:bg-[#382718] dark:text-[#ffb875]">
                    <Check aria-hidden="true" />
                    <AlertTitle className="font-semibold">Ссылка-приглашение обновлена</AlertTitle>
                    <AlertDescription className="text-[#604b39] dark:text-[#ebd7c6]">
                      Прежняя ссылка недействительна. Отправьте сотруднику новую ссылку.
                    </AlertDescription>
                  </Alert>
                )}
                {!invite.variables?.renew && <ErrorMessage error={invite.error} />}
                {invitationCopy.copyError && <p className="text-sm text-destructive" role="alert">Выделите и скопируйте ссылку вручную.</p>}
              </>
            ) : employee.accessState === "active" ? (
              <p className="text-sm text-muted-foreground">
                Сотрудник уже подключён к экосистеме.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                У вас нет прав для управления приглашением.
              </p>
            )}
          </CardContent>
        </Card>}
      </div>
      <EmployeeConfirmationSheet
        open={confirm !== null}
        onOpenChange={open => { if (!open) setConfirm(null); }}
        title={renewing ? "Обновить ссылку приглашения?" : "Отменить приглашение?"}
        description={renewing
          ? "Старая ссылка перестанет действовать. Отправьте сотруднику новую ссылку. Она будет действовать 7 дней."
          : "Ссылка перестанет действовать. Чтобы сотрудник смог подключиться, его нужно будет пригласить заново."}
        cancelLabel={renewing ? "Отмена" : "Оставить"}
        confirmLabel={renewing ? "Обновить" : "Отменить"}
        destructive
        pending={renewing ? invite.isPending : revoke.isPending}
        onConfirm={() => renewing
          ? invite.mutate({ key: renewalKey.current, renew: true })
          : revoke.mutate()}
      >
        <ErrorMessage error={renewing ? invite.error : revoke.error} />
      </EmployeeConfirmationSheet>
    </section>
  );
}

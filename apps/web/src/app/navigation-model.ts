import {
  Banknote,
  Building2,
  ClipboardCheck,
  ContactRound,
  Factory,
  FileText,
  HandCoins,
  Handshake,
  Landmark,
  Network,
  Package,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type Module = {
  id: string;
  name: string;
  icon: LucideIcon;
  sections: readonly (readonly [string, string])[];
};
export const modules: Module[] = [
  {
    id: "ecosystem",
    name: "Моя экосистема",
    icon: Building2,
    sections: [
      ["structure", "Структура экосистемы"],
      ["businesses", "Предприятия"],
      ["employees", "Сотрудники"],
      ["organizations", "Организации"],
      ["contracts", "Договоры"],
      ["counterparties", "Контрагенты"],
      ["partners", "Партнеры"],
    ],
  },
  {
    id: "money",
    name: "Деньги",
    icon: Wallet,
    sections: [
      ["cash", "Касса"],
      ["banks", "Банки"],
      ["loans", "Кредиты и займы"],
      ["payroll", "Зарплата"],
    ],
  },
  {
    id: "sales",
    name: "Продажи",
    icon: ShoppingBag,
    sections: [
      ["invoices", "Счета на оплату"],
      ["acts", "Акты выполненных работ"],
      ["catalog", "Номенклатура"],
    ],
  },
  {
    id: "settings",
    name: "Настройки",
    icon: Settings,
    sections: [
      ["fields", "Поля"],
      ["access", "Права доступа"],
    ],
  },
];
export const sectionIcons: Record<string, LucideIcon> = {
  employees: Users,
  businesses: Factory,
  organizations: Building2,
  contracts: FileText,
  counterparties: ContactRound,
  catalog: Package,
  structure: Network,
  partners: Handshake,
  cash: Wallet,
  banks: Landmark,
  loans: HandCoins,
  payroll: Banknote,
  invoices: Receipt,
  acts: ClipboardCheck,
  fields: SlidersHorizontal,
  access: ShieldCheck,
};

export function legacyWorkspaceLocation({ pathname, search, hash }: {
  pathname: string;
  search: string;
  hash: string;
}) {
  const isLegacyModule = pathname === "/company" || pathname.startsWith("/company/");
  const targetPath = isLegacyModule ? "/ecosystem" + pathname.slice("/company".length) : pathname;
  if (targetPath.replace(/\/$/, "") === "/ecosystem/businesses/departments") {
    const params = new URLSearchParams(search);
    const business = params.get("business");
    params.delete("business");
    const hasEnterpriseID = business && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(business);
    return {
      pathname: hasEnterpriseID ? `/ecosystem/businesses/${business}` : "/ecosystem/businesses",
      search: params.toString(),
      hash,
    };
  }
  if (isLegacyModule) {
    return {
      pathname: targetPath.replace(/\/$/, "") === "/ecosystem/catalog" ? "/sales/catalog" : targetPath,
      search,
      hash,
    };
  }
}

export function completeOrder(saved: readonly string[] | undefined, available: readonly string[]): string[] {
  const remaining = new Set(available);
  return [...(saved ?? []), ...available].filter(id => remaining.delete(id));
}

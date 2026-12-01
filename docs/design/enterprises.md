# Предприятия

Навигация «Список предприятий / Отделы» — действующий образец [оформления Tabs](components.md#tabs) и [размещения вкладок](patterns.md#вкладки-подразделов). Компонент [EnterpriseDirectoryTabs](../../apps/web/src/features/ecosystem/enterprise-directory-tabs.tsx) используется в v1 и v2. TabsTrigger рендерит React Router Link, сохраняя URL разделов и открытие ссылки в новой вкладке. Вкладки внутри карточки предприятия используют отдельное оформление.

[Catalog.tsx](../../apps/web/src/features/ecosystem/Catalog.tsx) использует общий Table, Badge, Button, Card, Input, Dialog, AlertDialog и ActionsMenu. Локальный [catalog-ui.tsx](../../apps/web/src/features/ecosystem/catalog-ui.tsx) использует общие компоненты на маршрутах предприятий и организаций. [catalog.css](../../apps/web/src/features/ecosystem/catalog.css) ограничен `.enterprise-ui`; дерево сохраняет отступы, линии связей и горизонтальную прокрутку только своей области. Короткие подтверждения используют AlertDialog с безопасным начальным фокусом, редакторы — Dialog с возвратом фокуса.

[Общий визуальный язык](../../DESIGN.md) · [Каталог компонентов](components.md) · [Критерии приёмки](../quality.md).

# Core

**Действующий архитектурный план ядра** · [draw.io](../../diagrams/services/core/current-plan-core.drawio) · [PNG](../../diagrams/services/core/действующий-архитектурный-план-ядро.png)

**Текущая реализация — Ядро (Core) · создание предприятия v2** · [draw.io](../../diagrams/services/core/current-implementation-core.drawio) · [PNG](../../diagrams/services/core/текущая-реализация-ядро-создание-предприятия-версия-2.png)

**Текущая реализация — Ядро (Core) · личная экосистема v2** · [draw.io](../../diagrams/services/core/current-implementation-personal-ecosystem-core.drawio) · [PNG](../../diagrams/services/core/текущая-реализация-ядро-личная-экосистема-версия-2.png)

**Эталонный архитектурный план ядра · утверждённая редакция 3** · [draw.io](../../diagrams/services/core/reference-plan-core.drawio) · [PNG](../../diagrams/services/core/эталонный-архитектурный-план-ядро.png)

Сценарий создания предприятия в API v2 подключён к внутреннему HTTP-маршруту Core. `EnterpriseService` резервирует ID в общем реестре и подготавливает отдельную базу предприятия. Реестр публикует запись после подготовки базы и сохранения владельца. [Диаграмма последовательности](../../diagrams/services/core/текущая-реализация-ядро-создание-предприятия-по-апи-2.png) · [Статус первого входа и подключения кабинета](../../work/personal-ecosystem.md#шаги).

Браузер обращается к API v1 через BFF. Core проверяет идентичность и доступ к экосистеме. Модули v1 взаимодействуют через явные порты и хранят данные в своих схемах общей базы Core. [Исходник обзора API v1](../../diagrams/services/core/current-implementation-v1-core.drawio).

- [Моя экосистема](modules/ecosystem/index.md) — сотрудники, справочники и назначения.
- [Настройки](modules/settings/index.md) — экосистемы, членства, роли, приглашения и личный порядок меню.
- [Деньги](modules/money/index.md) и [Продажи](modules/sales/index.md) — зарезервированные границы.

[Сборка модулей и маршрутизация](../../../services/core/main.go) · [Архитектура ядра](../../core-architecture.md) · [HTTP-контракт](../../api/openapi.json) · [Взаимодействие с web и BFF](../../interactions/list-employees.md).

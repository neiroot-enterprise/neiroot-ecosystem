# Core

**Действующий архитектурный план ядра** · [draw.io](../../diagrams/services/core/current-plan-core.drawio) · [PNG](../../diagrams/services/core/current-plan-core.png)

**Текущая реализация ядра** · [draw.io](../../diagrams/services/core/current-implementation-core.drawio) · [PNG](../../diagrams/services/core/current-implementation-core.png)

**Эталонный архитектурный план ядра · утверждённая редакция 2** · [draw.io](../../diagrams/services/core/reference-plan-core.drawio) · [PNG](../../diagrams/services/core/reference-plan-core.png)

Работающий Go-сервис содержит модули предметной области и хранит их данные в PostgreSQL. HTTP-вызовы браузера проходят через BFF. Core проверяет идентичность и доступ к экосистеме. Модули взаимодействуют через явные порты, владеют своими таблицами и развёртываются вместе.

- [Моя экосистема](modules/company/index.md) — сотрудники, справочники и назначения.
- В v2 модуль «Моя экосистема» резервирует ID предприятия в реестре Core и подготавливает его отдельную логическую базу. Видимость принадлежности возникает при записи версии схемы в реестр после установки права владельца. [Текущая реализация — Ядро (Core) · создание предприятия](../../diagrams/services/core/current-implementation-create-enterprise-core.png).
- [Настройки](modules/settings/index.md) — экосистемы, членства, роли, приглашения и личный порядок меню.
- [Деньги](modules/money/index.md) и [Продажи](modules/sales/index.md) — зарезервированные границы.

[Сборка модулей и маршрутизация](../../../services/core/main.go) · [Архитектура ядра](../../core-architecture.md) · [HTTP-контракт](../../api/openapi.json) · [Взаимодействие с web и BFF](../../interactions/list-employees.md).

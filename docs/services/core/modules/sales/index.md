# Продажи

**Действующий архитектурный план модуля «Продажи»** · [draw.io](../../../../diagrams/services/core/modules/sales/current-plan-sales.drawio) · [PNG](../../../../diagrams/services/core/modules/sales/current-plan-sales.png)

**Текущая реализация — Модуль «Продажи» · сайт на API v1** · [draw.io](../../../../diagrams/services/core/modules/sales/current-implementation-v1-sales.drawio) · [PNG](../../../../diagrams/services/core/modules/sales/current-implementation-v1-sales.png)

Все три раздела открывают экран «В разработке». В Core зарезервированы пакет и схема `sales`. [Меню сайта](../../../../../apps/web/src/app/navigation-model.ts) · [Миграция](../../../../../services/core/migrations/00001_initial.sql).

- **Счета на оплату:** список и создание счёта.
- **Акты выполненных работ:** список и создание акта.
- **Номенклатура:** перенесена из «Моей экосистемы» по плану 23 ноября; сейчас заглушка, список и создание остаются целевыми возможностями.

Это документы ядра. Воронка и управление сделками остаются ответственностью отдельного CRM-микросервиса; конкретное взаимодействие документов с CRM будет уточняться.

Граница зарезервирована. Сценарии документов относятся к целевой архитектуре.

[Сервис Core](../../index.md) · [Исходники модуля](../../../../../services/core/internal/modules/sales) · [Границы этапа](../../../../mvp.md).

# Настройки

**Действующий архитектурный план модуля «Настройки»** · [draw.io](../../../../diagrams/services/core/modules/settings/current-plan-settings.drawio) · [PNG](../../../../diagrams/services/core/modules/settings/current-plan-settings.png)

**Текущая реализация — Модуль «Настройки» · API v1** · [draw.io](../../../../diagrams/services/core/modules/settings/current-implementation-v1-settings.drawio) · [PNG](../../../../diagrams/services/core/modules/settings/current-implementation-v1-settings.png)

- **Поля:** настройка полей; типы, применимость и правила пользователь пока не определил.
- **Права доступа:** экран пока «В разработке»; серверные экосистемы, членства, приглашения и owner/admin/user принадлежат этому модулю. Детальные права по должностям отложены.

Кнопки создания, экраны списков и вложенные вкладки сохранены в этой документации. На архитектурной схеме показаны модули и основные разделы, без детализации экранов и диаграмм последовательностей.

Реализованы серверные экосистемы, членство, роли и приглашения.

Модуль также владеет персональным порядком навигации: `NavigationService` проверяет членство и порядок идентификаторов, отдельный PostgreSQL-адаптер читает и сохраняет списки в `settings.navigation_orders`. Ключ — tenant_id, subject, list_id; `modules` хранит порядок модулей, `sections:<moduleId>` — разделов. UPSERT заменяет только соответствующий список. RLS проверяет tenant и subject, составной FK привязывает настройки к членству. Это настройка оболочки без нового пользовательского раздела. [Правила](../../../../requirements.md#персональный-порядок-навигации) · [Контракт](../../../../api-contracts.md#личный-порядок-навигации).

В целевой модели личный порядок меню привязан к аккаунту. Для проверки действия «Настройки» используют сведения о владении и назначениях из «Моей экосистемы» через внутренний интерфейс ядра. Для рабочего запроса права проверяются в базе указанного предприятия, при необходимости с учётом конкретной записи. [Целевой путь запроса](../../../../api/enterprise-access-v2.md).

[Сервис Core](../../index.md) · [Исходники модуля](../../../../../services/core/internal/modules/settings) · [Границы этапа](../../../../mvp.md).

Порядок проверки членства, валидации и записи · [последовательность API v1](../../../../diagrams/services/core/modules/settings/current-implementation-v1-navigation-save-settings.png) · [draw.io](../../../../diagrams/services/core/modules/settings/current-implementation-v1-navigation-save-settings.drawio).

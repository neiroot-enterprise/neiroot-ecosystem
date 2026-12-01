# UML-диаграммы

Все UML-диаграммы проекта создаём и редактируем в draw.io. Исходник храним в файле `.drawio`, рядом публикуем PNG с русским именем. [Инструкция neiroot-uml](skill.md) связывает правила каталога, сверки и экспорта.

## Названия архитектурных схем

В разговоре, документации и заголовке на самом изображении указываем полное название представления и объект. Например, «Действующий архитектурный план — Ядро (Core)». Для последовательности работ используем отдельное название «план внедрения» или «глобальные этапы разработки».

| Представление | Имя исходника draw.io | Имя опубликованного изображения |
|---|---|---|
| Эталонный архитектурный план | `reference-plan-<объект>` | `эталонный-архитектурный-план-ядро.png` |
| Действующий архитектурный план | `current-plan-<объект>` | `действующий-архитектурный-план-платформа.png` |
| Текущая реализация | `current-implementation-<объект>` | `текущая-реализация-платформа.png` |

В имени исходника указываем технический идентификатор из каталога, например `platform`, `core`, `logistics` или `settings`. Для детальной схемы перед идентификатором добавляем сценарий, например `current-implementation-create-enterprise-core.drawio`. Версию API в имени исходника можно указать после `current-implementation-`, например `current-implementation-v1-ecosystem.drawio`.

Для всех публикаций архитектурных схем и легенды используем русские имена файлов в нижнем регистре с дефисами. Имя образуем из названия страницы draw.io. Оно содержит представление, объект и при необходимости сценарий и версию API. PNG, SVG и PDF одной схемы используют общее имя без расширения. Пометки о статусе и номер редакции указываем на холсте, чтобы ссылки на публикации сохранялись при принятии следующей редакции. На эталонном архитектурном плане, ожидающем решения владельцев, указываем «На рассмотрении» рядом с заголовком. [Как формируется имя при экспорте](export.md#локальный-экспорт-из-репозитория).

При изменении названия схемы согласованно обновляем заголовок страницы draw.io, подпись на холсте, публикации и ссылки в вики.

## Палитра схем текущей реализации

Для новых схем и при очередном редактировании используем палитру, согласованную 1 декабря 2026 года по предпросмотру Core v2 в чате.

| Элемент | Цвет |
|---|---|
| Холст | Тёмно-синий `#182331` |
| Граница сервиса, прикладной слой и домен | Светлый серо-голубой `#CCD7E3` |
| Граница модуля | Серо-голубой `#C2CFE0` |
| Карточки компонентов, порты и базы | Голубовато-серый `#B5C6D8` |
| Контуры светлых элементов и связи на светлом фоне | Сине-серый `#48627C` |
| Стрелки, пересекающие границу светлого блока и тёмного холста | Приглушённый голубой `#6D89A5` |
| Пунктир реализации интерфейса и его подпись на светлом фоне | Тёмно-зелёный `#1D4B3B` |
| Текст на светлых элементах | Тёмный `#171B1E` |
| Заголовок на тёмном холсте | Светлый `#F1F5F9` |
| Подзаголовок, легенда, примечания и подписи связей на тёмном холсте | Светлый серо-голубой `#C9D7E5` |

Задавайте цвета в исходнике draw.io и фиксируйте их параметром `adaptiveColors="none"`. Перед сдачей проверьте читаемость верхнего и нижнего текста в предпросмотре и экспортированном PNG.

## Как добавить согласованный сервис или модуль

В той же правке, в которой владельцы согласовали новый объект или договорились предусмотреть его на будущее, оформите его в UML.

1. Добавьте микросервис в действующий и эталонный архитектурные планы платформы. Внутренний модуль покажите внутри его сервиса на соответствующих планах. Если отдельного эталона сервиса пока нет, используйте ближайший эталон, в котором показан состав этого сервиса. Укажите согласованный статус. Для будущей возможности подпишите, какое решение о реализации ещё предстоит принять.
2. Для микросервиса создайте папку `docs/diagrams/services/<сервис>/`, для модуля — `docs/diagrams/services/<сервис>/modules/<модуль>/`. Сохраните в ней редактируемый `current-plan-<объект>.drawio` и PNG с русским именем. Покажите назначение и известные границы объекта. Каждый нарисованный вызов должен иметь основание в согласованном сценарии.
3. Добавьте объект в таблицу каталога, встройте PNG в раздел просмотра и свяжите его с профильной страницей. Обновите публикации затронутых планов и проверьте их. Схему текущей реализации добавляйте, когда её можно сверить с кодом и конфигурацией.

## Каталог схем

При добавлении или обновлении схемы встраивайте PNG в раздел объекта на этой странице. Рядом размещайте ссылки на полноразмерный PNG и редактируемый файл draw.io. Со страницы архитектуры, сервиса или модуля ведите ссылку к этому разделу. Перед сдачей откройте каталог в режиме просмотра Markdown и убедитесь, что рисунок виден прямо здесь.

| Объект | Действующий архитектурный план | Текущая реализация | Эталонный архитектурный план |
|---|---|---|---|
| Платформа | [draw.io](platform/current-plan-platform.drawio) · [PNG](platform/действующий-архитектурный-план-платформа.png) | [draw.io](platform/current-implementation-platform.drawio) · [PNG](platform/текущая-реализация-платформа.png) | [draw.io](platform/reference-plan-platform.drawio) · [PNG](platform/эталонный-архитектурный-план-платформа.png) |
| [Web](#текущая-реализация-web) | В составе платформы | API v2 · [draw.io](platform/current-implementation-web.drawio) · [PNG](platform/текущая-реализация-веб-интерфейс-апи-2.png) | В составе платформы |
| [Core](#схемы-core) | [draw.io](services/core/current-plan-core.drawio) · [PNG](services/core/действующий-архитектурный-план-ядро.png) | API v2 · [draw.io](services/core/current-implementation-core.drawio) · [PNG](services/core/текущая-реализация-ядро-создание-предприятия-версия-2.png) | [draw.io](services/core/reference-plan-core.drawio) · [PNG](services/core/эталонный-архитектурный-план-ядро.png) |
| BFF | [draw.io](services/bff/current-plan-bff.drawio) · [PNG](services/bff/действующий-архитектурный-план-веб-бэкенд.png) | API v1 · [draw.io](services/bff/current-implementation-v1-bff.drawio) · [PNG](services/bff/текущая-реализация-веб-бэкенд-апи-1.png) | — |
| ecosystem | [draw.io](services/core/modules/ecosystem/current-plan-ecosystem.drawio) · [PNG](services/core/modules/ecosystem/действующий-архитектурный-план-модуль-моя-экосистема.png) | API v1 · [draw.io](services/core/modules/ecosystem/current-implementation-v1-ecosystem.drawio) · [PNG](services/core/modules/ecosystem/текущая-реализация-модуль-моя-экосистема-апи-1.png) | — |
| money | [draw.io](services/core/modules/money/current-plan-money.drawio) · [PNG](services/core/modules/money/действующий-архитектурный-план-модуль-деньги.png) | Заглушки в меню сайта · [draw.io](services/core/modules/money/current-implementation-v1-money.drawio) · [PNG](services/core/modules/money/текущая-реализация-модуль-деньги-сайт-на-апи-1.png) | — |
| sales | [draw.io](services/core/modules/sales/current-plan-sales.drawio) · [PNG](services/core/modules/sales/действующий-архитектурный-план-модуль-продажи.png) | Заглушки в меню сайта · [draw.io](services/core/modules/sales/current-implementation-v1-sales.drawio) · [PNG](services/core/modules/sales/текущая-реализация-модуль-продажи-сайт-на-апи-1.png) | — |
| settings | [draw.io](services/core/modules/settings/current-plan-settings.drawio) · [PNG](services/core/modules/settings/действующий-архитектурный-план-модуль-настройки.png) | API v1 · [draw.io](services/core/modules/settings/current-implementation-v1-settings.drawio) · [PNG](services/core/modules/settings/текущая-реализация-модуль-настройки-апи-1.png) | — |
| ai-analyst | [draw.io](services/ai-analyst/current-plan-ai-analyst.drawio) · [PNG](services/ai-analyst/действующий-архитектурный-план-ии-аналитик.png) | — | — |
| AI-разработчик предприятия · будущая возможность | [draw.io](services/ai-developer/current-plan-ai-developer.drawio) · [PNG](services/ai-developer/действующий-архитектурный-план-ии-разработчик-предприятия.png) | — | — |
| ai-marketer | [draw.io](services/ai-marketer/current-plan-ai-marketer.drawio) · [PNG](services/ai-marketer/действующий-архитектурный-план-ии-маркетолог.png) | — | — |
| ai-sales | [draw.io](services/ai-sales/current-plan-ai-sales.drawio) · [PNG](services/ai-sales/действующий-архитектурный-план-ии-продажник.png) | — | — |
| ai-secretary | [draw.io](services/ai-secretary/current-plan-ai-secretary.drawio) · [PNG](services/ai-secretary/действующий-архитектурный-план-ии-секретарь.png) | — | — |
| analytics | [draw.io](services/analytics/current-plan-analytics.drawio) · [PNG](services/analytics/действующий-архитектурный-план-аналитика.png) | — | — |
| crm | [draw.io](services/crm/current-plan-crm.drawio) · [PNG](services/crm/действующий-архитектурный-план-управление-клиентами.png) | — | — |
| investments | [draw.io](services/investments/current-plan-investments.drawio) · [PNG](services/investments/действующий-архитектурный-план-инвестиции.png) | — | — |
| logistics | [draw.io](services/logistics/current-plan-logistics.drawio) · [PNG](services/logistics/действующий-архитектурный-план-логистика.png) | — | — |
| rental | [draw.io](services/rental/current-plan-rental.drawio) · [PNG](services/rental/действующий-архитектурный-план-аренда-машин.png) | — | — |
| tasks | [draw.io](services/tasks/current-plan-tasks.drawio) · [PNG](services/tasks/действующий-архитектурный-план-задачи.png) | — | — |

[Последовательность сохранения личного меню · API v1](services/core/modules/settings/текущая-реализация-модуль-настройки-апи-1-сохранение-порядка-меню.png) · [draw.io](services/core/modules/settings/current-implementation-v1-navigation-save-settings.drawio).

В реализации этой рабочей копии по [Compose](../../compose.yml) есть Web, BFF, Core, Traefik, Keycloak, PostgreSQL и две задачи миграции. Для отраслевых сервисов, аналитики и AI в этой копии доступны архитектурные планы. Уточнения проверок фиксируются в [журнале](../history/project-log.md).

**Публикации действующего архитектурного плана.** Платформа — [PNG](platform/действующий-архитектурный-план-платформа.png) и [PDF](../../output/pdf/действующий-архитектурный-план-платформа.pdf). Core — [PNG](services/core/действующий-архитектурный-план-ядро.png) и [PDF](../../output/pdf/действующий-архитектурный-план-ядро.pdf). Исходники указаны в столбце «Действующий архитектурный план».

**История переноса.** [Платформа v0.9](architecture.drawio) и [Core v0.3](core-architecture.drawio) сохраняют прежний обзор с предложениями и целевыми зависимостями. В плане платформы возможная связь AI-продажника с арендой оставлена открытой. Средства кеширования, мониторинга, резервирования и поставщик S3 уточняются на профильном этапе. Основания для планов — [архитектура](../architecture.md), [состав Core](../core-architecture.md), [решения](../decisions.md) и [модель графа ecosystem](../services/core/modules/ecosystem/ecosystem-graph.md). Для реализации сверять [Compose](../../compose.yml), [сборку модулей Core](../../services/core/main.go), [BFF](../../services/bff/main.go) и миграции. У money и sales пока есть пакеты и схемы БД, прикладные сценарии отложены.

## Схемы платформы

Архитектурный комплект этапа 0 принят 30 ноября 2026 года. [Решение D40](../decisions.md#30-ноября-2026--приёмка-этапа-0) · [Личная структура и полномочия в предприятии](../api/enterprise-access-v2.md). Векторные публикации действующих архитектурных планов — [платформа](platform/действующий-архитектурный-план-платформа.svg) и [ядро](services/core/действующий-архитектурный-план-ядро.svg).

<details>
<summary>Платформа · Текущая реализация</summary>

![Платформа · Текущая реализация](platform/текущая-реализация-платформа.png)

[Открыть PNG](platform/текущая-реализация-платформа.png) · [Редактировать в draw.io](platform/current-implementation-platform.drawio)

</details>

<details>
<summary>Платформа · Действующий архитектурный план</summary>

![Платформа · Действующий архитектурный план](platform/действующий-архитектурный-план-платформа.png)

[Открыть PNG](platform/действующий-архитектурный-план-платформа.png) · [Редактировать в draw.io](platform/current-plan-platform.drawio)

</details>

<details>
<summary>Платформа · Эталонный архитектурный план · утверждённая редакция 4</summary>

![Платформа · Эталонный архитектурный план · утверждённая редакция 4](platform/эталонный-архитектурный-план-платформа.png)

[Открыть PNG](platform/эталонный-архитектурный-план-платформа.png) · [Редактировать в draw.io](platform/reference-plan-platform.drawio)

</details>

### Текущая реализация Web

![Текущая реализация — Web · API v2](platform/текущая-реализация-веб-интерфейс-апи-2.png)

[Открыть PNG](platform/текущая-реализация-веб-интерфейс-апи-2.png) · [Редактировать в draw.io](platform/current-implementation-web.drawio) · [Оболочка и выбор экрана](../../apps/web/src/app/ApplicationV2.tsx) · [Состав меню](../../apps/web/src/app/navigation-model.ts) · [Правило обновления навигации на схеме](review.md#навигация-web).

## Схемы Core

На обоих архитектурных планах ядра показаны общий реестр и рабочие базы предприятий. Для выбранного предприятия Core обращается к его отдельной логической базе. На эталонном архитектурном плане А и Б приведены как пример. [Решение о модели хранения](../decisions.md#30-ноября-2026--модель-хранения-первого-выпуска).

**Текущая реализация — Ядро (Core) · создание предприятия по API v2.** Резервирование ID, подготовка рабочей базы и повтор запроса после сбоя. [Последовательность в draw.io](services/core/current-implementation-create-enterprise-core.drawio) · [Открыть PNG](services/core/текущая-реализация-ядро-создание-предприятия-по-апи-2.png).

![Текущая реализация — Ядро (Core) · создание предприятия по API v2](services/core/текущая-реализация-ядро-создание-предприятия-по-апи-2.png)

**Этап 3 · прекращение последнего назначения.** [Редактировать последовательность](services/core/current-plan-revoke-access-core.drawio) · [Открыть PNG](services/core/действующий-архитектурный-план-ядро-отзыв-доступа.png).

![Действующий архитектурный план ядра — увольнение при недоступном реестре](services/core/действующий-архитектурный-план-ядро-отзыв-доступа.png)

### Текущая реализация — Ядро (Core) · создание предприятия v2

Схема показывает входной HTTP-адаптер, прикладной сценарий, доменную проверку имени и два выходных порта с реализациями. HTTP-адаптер переводит причины ошибок сценария в ответы API. [Сборка в Core](../../services/core/main.go) · [Правила отрисовки портов и адаптеров](review.md#как-показывать-порты-и-адаптеры).

![Текущая реализация — Ядро (Core) · создание предприятия v2](services/core/текущая-реализация-ядро-создание-предприятия-версия-2.png)

[Открыть PNG](services/core/текущая-реализация-ядро-создание-предприятия-версия-2.png) · [Редактировать в draw.io](services/core/current-implementation-core.drawio)

**Текущая реализация — Ядро (Core) · личная экосистема v2.** BFF передаёт запрос ко внутреннему HTTP-маршруту Core с Bearer-токеном. Core определяет личную экосистему аккаунта по паре issuer и subject, читает готовые предприятия из реестра и сохраняет название. [Открыть PNG](services/core/текущая-реализация-ядро-личная-экосистема-версия-2.png) · [Редактировать в draw.io](services/core/current-implementation-personal-ecosystem-core.drawio).

![Текущая реализация — Ядро (Core) · личная экосистема v2](services/core/текущая-реализация-ядро-личная-экосистема-версия-2.png)

Оба API работают в одном процессе Core. [Обзор API v1 в draw.io](services/core/current-implementation-v1-core.drawio) · [PNG](services/core/текущая-реализация-ядро-апи-1.png) · [«Моя экосистема»](services/core/modules/ecosystem/текущая-реализация-модуль-моя-экосистема-апи-1.png) · [«Настройки»](services/core/modules/settings/текущая-реализация-модуль-настройки-апи-1.png) · [Маршруты и подключение адаптеров](../../services/core/main.go).

### Действующий архитектурный план Core

![Действующий архитектурный план Core — модули, разделы и зависимости](services/core/действующий-архитектурный-план-ядро.png)

[Открыть PNG](services/core/действующий-архитектурный-план-ядро.png) · [Редактировать в draw.io](services/core/current-plan-core.drawio)

### Эталонный архитектурный план Core

![Эталонный архитектурный план ядра · утверждённая редакция 3 · общий реестр и базы отдельных предприятий](services/core/эталонный-архитектурный-план-ядро.png)

[Открыть PNG](services/core/эталонный-архитектурный-план-ядро.png) · [Редактировать в draw.io](services/core/reference-plan-core.drawio)

## Схемы модулей Core

<details>
<summary>Моя экосистема · ecosystem</summary>

Схемы ниже описывают рабочие разделы модуля на API v1. Сценарии v2 показаны на схемах [личной экосистемы](services/core/текущая-реализация-ядро-личная-экосистема-версия-2.png) и [создания предприятия](services/core/текущая-реализация-ядро-создание-предприятия-по-апи-2.png).

![Текущая реализация — Модуль «Моя экосистема» · API v1](services/core/modules/ecosystem/текущая-реализация-модуль-моя-экосистема-апи-1.png)

[Открыть PNG](services/core/modules/ecosystem/текущая-реализация-модуль-моя-экосистема-апи-1.png) · [Редактировать в draw.io](services/core/modules/ecosystem/current-implementation-v1-ecosystem.drawio)

![Текущая реализация — Модуль «Моя экосистема» · API v1 · техническая схема](services/core/modules/ecosystem/текущая-реализация-модуль-моя-экосистема-апи-1-техническая-схема.png)

[Открыть техническую схему в PNG](services/core/modules/ecosystem/текущая-реализация-модуль-моя-экосистема-апи-1-техническая-схема.png) · [Редактировать в draw.io](services/core/modules/ecosystem/current-implementation-v1-technical-ecosystem.drawio)

![Моя экосистема · Действующий архитектурный план](services/core/modules/ecosystem/действующий-архитектурный-план-модуль-моя-экосистема.png)

[Открыть PNG](services/core/modules/ecosystem/действующий-архитектурный-план-модуль-моя-экосистема.png) · [Редактировать в draw.io](services/core/modules/ecosystem/current-plan-ecosystem.drawio)

</details>

<details>
<summary>money</summary>

![Текущая реализация — Модуль «Деньги» · сайт на API v1](services/core/modules/money/текущая-реализация-модуль-деньги-сайт-на-апи-1.png)

[Открыть PNG](services/core/modules/money/текущая-реализация-модуль-деньги-сайт-на-апи-1.png) · [Редактировать в draw.io](services/core/modules/money/current-implementation-v1-money.drawio).

![Деньги · Действующий архитектурный план](services/core/modules/money/действующий-архитектурный-план-модуль-деньги.png)

[Открыть PNG](services/core/modules/money/действующий-архитектурный-план-модуль-деньги.png) · [Редактировать в draw.io](services/core/modules/money/current-plan-money.drawio)

</details>

<details>
<summary>sales</summary>

![Текущая реализация — Модуль «Продажи» · сайт на API v1](services/core/modules/sales/текущая-реализация-модуль-продажи-сайт-на-апи-1.png)

[Открыть PNG](services/core/modules/sales/текущая-реализация-модуль-продажи-сайт-на-апи-1.png) · [Редактировать в draw.io](services/core/modules/sales/current-implementation-v1-sales.drawio).

![Продажи · Действующий архитектурный план](services/core/modules/sales/действующий-архитектурный-план-модуль-продажи.png)

[Открыть PNG](services/core/modules/sales/действующий-архитектурный-план-модуль-продажи.png) · [Редактировать в draw.io](services/core/modules/sales/current-plan-sales.drawio)

</details>

<details>
<summary>settings</summary>

![Текущая реализация — Модуль «Настройки» · API v1](services/core/modules/settings/текущая-реализация-модуль-настройки-апи-1.png)

[Открыть PNG](services/core/modules/settings/текущая-реализация-модуль-настройки-апи-1.png) · [Редактировать в draw.io](services/core/modules/settings/current-implementation-v1-settings.drawio)

![Настройки · Действующий архитектурный план](services/core/modules/settings/действующий-архитектурный-план-модуль-настройки.png)

[Открыть PNG](services/core/modules/settings/действующий-архитектурный-план-модуль-настройки.png) · [Редактировать в draw.io](services/core/modules/settings/current-plan-settings.drawio)

![Текущая реализация — Модуль «Настройки» · API v1 · сохранение порядка меню](services/core/modules/settings/текущая-реализация-модуль-настройки-апи-1-сохранение-порядка-меню.png)

[Открыть PNG](services/core/modules/settings/текущая-реализация-модуль-настройки-апи-1-сохранение-порядка-меню.png) · [Редактировать в draw.io](services/core/modules/settings/current-implementation-v1-navigation-save-settings.drawio)

</details>

## Схемы остальных сервисов

### AI-разработчик предприятия

Будущая возможность. На схеме показаны два результата обращения из кабинета предприятия и полномочия сотрудника. [Согласованные сценарии](../philosophy/enterprise-extensions.md#два-возможных-сценария-серверного-агента).

![Действующий архитектурный план — AI-разработчик предприятия](services/ai-developer/действующий-архитектурный-план-ии-разработчик-предприятия.png)

[Открыть PNG](services/ai-developer/действующий-архитектурный-план-ии-разработчик-предприятия.png) · [Редактировать в draw.io](services/ai-developer/current-plan-ai-developer.drawio)

<details>
<summary>ai-analyst</summary>

![AI-аналитик · Действующий архитектурный план](services/ai-analyst/действующий-архитектурный-план-ии-аналитик.png)

[Открыть PNG](services/ai-analyst/действующий-архитектурный-план-ии-аналитик.png) · [Редактировать в draw.io](services/ai-analyst/current-plan-ai-analyst.drawio)

</details>

<details>
<summary>ai-marketer</summary>

![AI-маркетолог · Действующий архитектурный план](services/ai-marketer/действующий-архитектурный-план-ии-маркетолог.png)

[Открыть PNG](services/ai-marketer/действующий-архитектурный-план-ии-маркетолог.png) · [Редактировать в draw.io](services/ai-marketer/current-plan-ai-marketer.drawio)

</details>

<details>
<summary>ai-sales</summary>

![AI-продажник · Действующий архитектурный план](services/ai-sales/действующий-архитектурный-план-ии-продажник.png)

[Открыть PNG](services/ai-sales/действующий-архитектурный-план-ии-продажник.png) · [Редактировать в draw.io](services/ai-sales/current-plan-ai-sales.drawio)

</details>

<details>
<summary>ai-secretary</summary>

![AI-секретарь · Действующий архитектурный план](services/ai-secretary/действующий-архитектурный-план-ии-секретарь.png)

[Открыть PNG](services/ai-secretary/действующий-архитектурный-план-ии-секретарь.png) · [Редактировать в draw.io](services/ai-secretary/current-plan-ai-secretary.drawio)

</details>

<details>
<summary>analytics</summary>

![Аналитика · Действующий архитектурный план](services/analytics/действующий-архитектурный-план-аналитика.png)

[Открыть PNG](services/analytics/действующий-архитектурный-план-аналитика.png) · [Редактировать в draw.io](services/analytics/current-plan-analytics.drawio)

</details>

<details>
<summary>bff</summary>

![Текущая реализация — Web BFF · API v1](services/bff/текущая-реализация-веб-бэкенд-апи-1.png)

[Открыть PNG](services/bff/текущая-реализация-веб-бэкенд-апи-1.png) · [Редактировать в draw.io](services/bff/current-implementation-v1-bff.drawio) · [Маршруты и прокси](../../services/bff/main.go)

![Web BFF · Действующий архитектурный план](services/bff/действующий-архитектурный-план-веб-бэкенд.png)

[Открыть PNG](services/bff/действующий-архитектурный-план-веб-бэкенд.png) · [Редактировать в draw.io](services/bff/current-plan-bff.drawio)

</details>

<details>
<summary>crm</summary>

![CRM · Действующий архитектурный план](services/crm/действующий-архитектурный-план-управление-клиентами.png)

[Открыть PNG](services/crm/действующий-архитектурный-план-управление-клиентами.png) · [Редактировать в draw.io](services/crm/current-plan-crm.drawio)

</details>

<details>
<summary>investments</summary>

![Инвестиции · Действующий архитектурный план](services/investments/действующий-архитектурный-план-инвестиции.png)

[Открыть PNG](services/investments/действующий-архитектурный-план-инвестиции.png) · [Редактировать в draw.io](services/investments/current-plan-investments.drawio)

</details>

<details>
<summary>logistics</summary>

![Логистика · Действующий архитектурный план](services/logistics/действующий-архитектурный-план-логистика.png)

[Открыть PNG](services/logistics/действующий-архитектурный-план-логистика.png) · [Редактировать в draw.io](services/logistics/current-plan-logistics.drawio)

</details>

<details>
<summary>rental</summary>

![Аренда машин · Действующий архитектурный план](services/rental/действующий-архитектурный-план-аренда-машин.png)

[Открыть PNG](services/rental/действующий-архитектурный-план-аренда-машин.png) · [Редактировать в draw.io](services/rental/current-plan-rental.drawio)

</details>

<details>
<summary>tasks</summary>

![Задачи · Действующий архитектурный план](services/tasks/действующий-архитектурный-план-задачи.png)

[Открыть PNG](services/tasks/действующий-архитектурный-план-задачи.png) · [Редактировать в draw.io](services/tasks/current-plan-tasks.drawio)

</details>

## Сверка архитектуры

[Правила сверки архитектуры](review.md) определяют, что показывать на схемах, как сверять текущую реализацию и как обновлять утверждённые планы.

### Легенда и согласование новых обозначений

**Редакция 1 утверждена владельцами 26 ноября 2026 года.** [Решение D34](../decisions.md#26-ноября-2026--легенда-архитектурных-uml). [Посмотреть визуальную таблицу](легенда-архитектурных-схем.png) · [Открыть исходник в draw.io](notation.drawio). Таблица показывает фигуры на примерах Neiroot. В Neiroot внутренний модуль обозначаем прямоугольником с двумя выступами слева (Module), пользовательские разделы — списком под заголовком «Разделы интерфейса» внутри фигуры модуля, логическую базу — цилиндром. Это соглашения проекта. Микросервис обозначаем карточкой Component с маленьким значком в правом верхнем углу. Основания для обозначений: [UML 2.5.1](https://www.omg.org/spec/UML/2.5.1), [фигуры draw.io](https://www.drawio.com/docs/diagram-types/uml/component-diagrams/), [предоставляемый и требуемый интерфейсы](https://www.ibm.com/docs/en/dma?topic=diagrams-interfaces).

![Легенда UML · редакция 1](легенда-архитектурных-схем.png)

[Открыть PNG](легенда-архитектурных-схем.png) · [Редактировать в draw.io](notation.drawio)

Порядок согласования применяется ко всем трём представлениям архитектуры.

1. Для нового объекта сначала найти в утверждённой легенде обозначение с тем же смыслом. Например, для нового микросервиса взять карточку компонента и вписать его название, стек и назначение. Повторное согласование фигуры в таком случае не требуется.
2. Если появился новый **смысл** элемента или связи, изменяется значение знакомого знака либо нужен новый вид диаграммы, подготовить отдельный пример для согласования. Указать, что требуется показать, почему существующей легенды недостаточно, как читать предложенный знак или диаграмму и где применять. Показать владельцам пример в PNG с объектами проекта. Привести источник UML, а для собственного обозначения явно указать его статус.
3. До решения владельцев использовать новое обозначение только в черновом примере. При замечаниях исправить пример и показать его повторно. При отклонении сохранить действующую легенду.
4. После явного утверждения владельцами обновить редактируемую легенду и PNG, зафиксировать редакцию, дату, основание и область применения в [решениях](../decisions.md). Проверить затронутые схемы реализации, плана и эталона. Если вместе с обозначением владельцы утвердили архитектурное решение, применить [порядок обновления эталона](review.md#после-утверждения-архитектурного-решения).

## Редактирование и экспорт

[Инструкция по работе с draw.io и экспорту PNG, SVG и PDF](export.md).

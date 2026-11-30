# UML-диаграммы

Все UML-диаграммы проекта создаём и редактируем в draw.io. Исходник — файл `.drawio`. Рядом сохраняем одноимённый PNG для просмотра. [Полная инструкция скилла neiroot-uml](skill.md) использует правила этого каталога и действующую легенду.

## Названия архитектурных схем

В разговоре, документации и заголовке на самом изображении указываем полное название представления и объект. Например, «Действующий архитектурный план — Ядро (Core)». Для последовательности работ используем отдельное название «план внедрения» или «глобальные этапы разработки».

| Представление | Имя файла без расширения | Пример |
|---|---|---|
| Эталонный архитектурный план | `reference-plan-<объект>` | `reference-plan-core.png` |
| Действующий архитектурный план | `current-plan-<объект>` | `current-plan-platform.png` |
| Текущая реализация | `current-implementation-<объект>` | `current-implementation-company.png` |

В конце имени подставляем идентификатор объекта из каталога. Для платформы это `platform`, для ядра — `core`, для другого сервиса или модуля — имя его папки, например `logistics` или `settings`. У исходника draw.io и его изображений PNG и SVG общее базовое имя. Для детальной схемы одного объекта перед его идентификатором добавляем название сценария. На эталонном архитектурном плане, ожидающем решения владельцев, рядом с заголовком ставим пометку «На рассмотрении».

Правила действуют для всех архитектурных представлений в каталоге. При изменении названия вместе обновляем исходник, заголовок на холсте, экспортированные изображения и ссылки в вики.

## Как добавить согласованный сервис или модуль

В той же правке, в которой владельцы согласовали новый объект или договорились предусмотреть его на будущее, оформите его в UML.

1. Добавьте микросервис в действующий и эталонный архитектурные планы платформы. Внутренний модуль покажите внутри его сервиса на соответствующих планах. Если отдельного эталона сервиса пока нет, используйте ближайший эталон, в котором показан состав этого сервиса. Укажите согласованный статус. Для будущей возможности подпишите, какое решение о реализации ещё предстоит принять.
2. Для микросервиса создайте папку `docs/diagrams/services/<сервис>/`, для модуля — `docs/diagrams/services/<сервис>/modules/<модуль>/`. Сохраните в ней редактируемый `current-plan-<объект>.drawio` и одноимённый PNG. Покажите назначение и известные границы объекта. Каждый нарисованный вызов должен иметь основание в согласованном сценарии.
3. Добавьте объект в таблицу каталога, встройте PNG в раздел просмотра и свяжите его с профильной страницей. Обновите публикации затронутых планов и проверьте их. Схему текущей реализации добавляйте, когда её можно сверить с кодом и конфигурацией.

## Каталог схем

При добавлении или обновлении схемы встраивайте PNG в раздел объекта на этой странице. Рядом размещайте ссылки на полноразмерный PNG и редактируемый файл draw.io. Со страницы архитектуры, сервиса или модуля ведите ссылку к этому разделу. Перед сдачей откройте каталог в режиме просмотра Markdown и убедитесь, что рисунок виден прямо здесь.

| Объект | Действующий архитектурный план | Текущая реализация | Эталонный архитектурный план |
|---|---|---|---|
| Платформа | [draw.io](platform/current-plan-platform.drawio) · [PNG](platform/current-plan-platform.png) | [draw.io](platform/current-implementation-platform.drawio) · [PNG](platform/current-implementation-platform.png) | [draw.io](platform/reference-plan-platform.drawio) · [PNG](platform/reference-plan-platform.png) |
| [Core — просмотр трёх схем](#схемы-core) | [draw.io](services/core/current-plan-core.drawio) · [PNG](services/core/current-plan-core.png) | [draw.io](services/core/current-implementation-core.drawio) · [PNG](services/core/current-implementation-core.png) | [draw.io](services/core/reference-plan-core.drawio) · [PNG](services/core/reference-plan-core.png) |
| BFF | [draw.io](services/bff/current-plan-bff.drawio) · [PNG](services/bff/current-plan-bff.png) | [draw.io](services/bff/current-implementation-bff.drawio) · [PNG](services/bff/current-implementation-bff.png) | — |
| company | [draw.io](services/core/modules/company/current-plan-company.drawio) · [PNG](services/core/modules/company/current-plan-company.png) | [draw.io](services/core/modules/company/current-implementation-company.drawio) · [PNG](services/core/modules/company/current-implementation-company.png) | — |
| money | [draw.io](services/core/modules/money/current-plan-money.drawio) · [PNG](services/core/modules/money/current-plan-money.png) | — | — |
| sales | [draw.io](services/core/modules/sales/current-plan-sales.drawio) · [PNG](services/core/modules/sales/current-plan-sales.png) | — | — |
| settings | [draw.io](services/core/modules/settings/current-plan-settings.drawio) · [PNG](services/core/modules/settings/current-plan-settings.png) | [draw.io](services/core/modules/settings/current-implementation-settings.drawio) · [PNG](services/core/modules/settings/current-implementation-settings.png) | — |
| ai-analyst | [draw.io](services/ai-analyst/current-plan-ai-analyst.drawio) · [PNG](services/ai-analyst/current-plan-ai-analyst.png) | — | — |
| AI-разработчик предприятия · будущая возможность | [draw.io](services/ai-developer/current-plan-ai-developer.drawio) · [PNG](services/ai-developer/current-plan-ai-developer.png) | — | — |
| ai-marketer | [draw.io](services/ai-marketer/current-plan-ai-marketer.drawio) · [PNG](services/ai-marketer/current-plan-ai-marketer.png) | — | — |
| ai-sales | [draw.io](services/ai-sales/current-plan-ai-sales.drawio) · [PNG](services/ai-sales/current-plan-ai-sales.png) | — | — |
| ai-secretary | [draw.io](services/ai-secretary/current-plan-ai-secretary.drawio) · [PNG](services/ai-secretary/current-plan-ai-secretary.png) | — | — |
| analytics | [draw.io](services/analytics/current-plan-analytics.drawio) · [PNG](services/analytics/current-plan-analytics.png) | — | — |
| crm | [draw.io](services/crm/current-plan-crm.drawio) · [PNG](services/crm/current-plan-crm.png) | — | — |
| investments | [draw.io](services/investments/current-plan-investments.drawio) · [PNG](services/investments/current-plan-investments.png) | — | — |
| logistics | [draw.io](services/logistics/current-plan-logistics.drawio) · [PNG](services/logistics/current-plan-logistics.png) | — | — |
| rental | [draw.io](services/rental/current-plan-rental.drawio) · [PNG](services/rental/current-plan-rental.png) | — | — |
| tasks | [draw.io](services/tasks/current-plan-tasks.drawio) · [PNG](services/tasks/current-plan-tasks.png) | — | — |

[Последовательность сохранения личного меню](services/core/modules/settings/current-implementation-navigation-save-settings.png) · [draw.io](services/core/modules/settings/current-implementation-navigation-save-settings.drawio).

**Публикации действующего архитектурного плана.** Платформа — [PNG](platform/current-plan-platform.png) и [PDF](../../output/pdf/current-plan-platform.pdf). Core — [PNG](services/core/current-plan-core.png) и [PDF](../../output/pdf/current-plan-core.pdf). Исходники указаны в столбце «Действующий архитектурный план».

**История переноса.** [Платформа v0.9](architecture.drawio) и [Core v0.3](core-architecture.drawio) сохраняют прежний обзор с предложениями и целевыми зависимостями. В плане платформы возможная связь AI-продажника с арендой оставлена открытой. Средства кеширования, мониторинга, резервирования и поставщик S3 уточняются на профильном этапе. Основания для планов — [архитектура](../architecture.md), [состав Core](../core-architecture.md), [решения](../decisions.md) и [модель графа company](../services/core/modules/company/ecosystem-graph.md). Для реализации сверять [Compose](../../compose.yml), [сборку модулей Core](../../services/core/main.go), [BFF](../../services/bff/main.go) и миграции. У money и sales пока есть пакеты и схемы БД, прикладные сценарии отложены.

## Схемы платформы

Архитектурный комплект этапа 0 принят 30 ноября 2026 года. [Решение D40](../decisions.md#30-ноября-2026--приёмка-этапа-0) · [Личная структура и полномочия в предприятии](../api/enterprise-access-v2.md). Векторные публикации действующих архитектурных планов — [платформа](platform/current-plan-platform.svg) и [ядро](services/core/current-plan-core.svg).

<details>
<summary>Платформа · Текущая реализация</summary>

![Платформа · Текущая реализация](platform/current-implementation-platform.png)

[Открыть PNG](platform/current-implementation-platform.png) · [Редактировать в draw.io](platform/current-implementation-platform.drawio)

</details>

<details>
<summary>Платформа · Действующий архитектурный план</summary>

![Платформа · Действующий архитектурный план](platform/current-plan-platform.png)

[Открыть PNG](platform/current-plan-platform.png) · [Редактировать в draw.io](platform/current-plan-platform.drawio)

</details>

<details>
<summary>Платформа · Эталонный архитектурный план · утверждённая редакция 4</summary>

![Платформа · Эталонный архитектурный план · утверждённая редакция 4](platform/reference-plan-platform.png)

[Открыть PNG](platform/reference-plan-platform.png) · [Редактировать в draw.io](platform/reference-plan-platform.drawio)

</details>

## Схемы Core

**Текущая реализация — Ядро (Core) · создание предприятия.** Резервирование ID, подготовка рабочей базы и повтор запроса после сбоя. [Последовательность в draw.io](services/core/current-implementation-create-enterprise-core.drawio) · [Открыть PNG](services/core/current-implementation-create-enterprise-core.png).

**Этап 3 · прекращение последнего назначения.** [Редактировать последовательность](services/core/current-plan-revoke-access-core.drawio) · [Открыть PNG](services/core/current-plan-revoke-access-core.png).

![Действующий архитектурный план ядра — увольнение при недоступном реестре](services/core/current-plan-revoke-access-core.png)

### Текущая реализация Core

![Текущая реализация Core — модули и разделы интерфейса, порты и адаптеры справочников company и личного меню settings](services/core/current-implementation-core.png)

[Открыть PNG](services/core/current-implementation-core.png) · [Редактировать в draw.io](services/core/current-implementation-core.drawio)

Подробные схемы реализации модулей — [company](services/core/modules/company/current-implementation-company.png) и [settings](services/core/modules/settings/current-implementation-settings.png). Сборку сценариев и адаптеров обоих модулей показывает [точка входа Core](../../services/core/main.go).

### Действующий архитектурный план Core

![Действующий архитектурный план Core — модули, разделы и зависимости](services/core/current-plan-core.png)

[Открыть PNG](services/core/current-plan-core.png) · [Редактировать в draw.io](services/core/current-plan-core.drawio)

### Эталонный архитектурный план Core

![Эталонный архитектурный план ядра · утверждённая редакция 2 · общий реестр и базы отдельных предприятий](services/core/reference-plan-core.png)

[Открыть PNG](services/core/reference-plan-core.png) · [Редактировать в draw.io](services/core/reference-plan-core.drawio)

## Схемы модулей Core

<details>
<summary>Моя экосистема · company</summary>

![Моя экосистема · Текущая реализация](services/core/modules/company/current-implementation-company.png)

[Открыть PNG](services/core/modules/company/current-implementation-company.png) · [Редактировать в draw.io](services/core/modules/company/current-implementation-company.drawio)

![Текущая реализация модуля «Моя экосистема» — предприятия, сотрудники и организации](services/core/modules/company/current-implementation-technical-company.png)

[Открыть техническую схему в PNG](services/core/modules/company/current-implementation-technical-company.png) · [Редактировать в draw.io](services/core/modules/company/current-implementation-technical-company.drawio)

![Моя экосистема · Действующий архитектурный план](services/core/modules/company/current-plan-company.png)

[Открыть PNG](services/core/modules/company/current-plan-company.png) · [Редактировать в draw.io](services/core/modules/company/current-plan-company.drawio)

</details>

<details>
<summary>money</summary>

![Деньги · Действующий архитектурный план](services/core/modules/money/current-plan-money.png)

[Открыть PNG](services/core/modules/money/current-plan-money.png) · [Редактировать в draw.io](services/core/modules/money/current-plan-money.drawio)

</details>

<details>
<summary>sales</summary>

![Продажи · Действующий архитектурный план](services/core/modules/sales/current-plan-sales.png)

[Открыть PNG](services/core/modules/sales/current-plan-sales.png) · [Редактировать в draw.io](services/core/modules/sales/current-plan-sales.drawio)

</details>

<details>
<summary>settings</summary>

![Настройки · Текущая реализация](services/core/modules/settings/current-implementation-settings.png)

[Открыть PNG](services/core/modules/settings/current-implementation-settings.png) · [Редактировать в draw.io](services/core/modules/settings/current-implementation-settings.drawio)

![Настройки · Действующий архитектурный план](services/core/modules/settings/current-plan-settings.png)

[Открыть PNG](services/core/modules/settings/current-plan-settings.png) · [Редактировать в draw.io](services/core/modules/settings/current-plan-settings.drawio)

![Сохранение порядка меню · Текущая реализация](services/core/modules/settings/current-implementation-navigation-save-settings.png)

[Открыть PNG](services/core/modules/settings/current-implementation-navigation-save-settings.png) · [Редактировать в draw.io](services/core/modules/settings/current-implementation-navigation-save-settings.drawio)

</details>

## Схемы остальных сервисов

### AI-разработчик предприятия

Будущая возможность. На схеме показаны два результата обращения из кабинета предприятия и полномочия сотрудника. [Согласованные сценарии](../philosophy/enterprise-extensions.md#два-возможных-сценария-серверного-агента).

![Действующий архитектурный план — AI-разработчик предприятия](services/ai-developer/current-plan-ai-developer.png)

[Открыть PNG](services/ai-developer/current-plan-ai-developer.png) · [Редактировать в draw.io](services/ai-developer/current-plan-ai-developer.drawio)

<details>
<summary>ai-analyst</summary>

![AI-аналитик · Действующий архитектурный план](services/ai-analyst/current-plan-ai-analyst.png)

[Открыть PNG](services/ai-analyst/current-plan-ai-analyst.png) · [Редактировать в draw.io](services/ai-analyst/current-plan-ai-analyst.drawio)

</details>

<details>
<summary>ai-marketer</summary>

![AI-маркетолог · Действующий архитектурный план](services/ai-marketer/current-plan-ai-marketer.png)

[Открыть PNG](services/ai-marketer/current-plan-ai-marketer.png) · [Редактировать в draw.io](services/ai-marketer/current-plan-ai-marketer.drawio)

</details>

<details>
<summary>ai-sales</summary>

![AI-продажник · Действующий архитектурный план](services/ai-sales/current-plan-ai-sales.png)

[Открыть PNG](services/ai-sales/current-plan-ai-sales.png) · [Редактировать в draw.io](services/ai-sales/current-plan-ai-sales.drawio)

</details>

<details>
<summary>ai-secretary</summary>

![AI-секретарь · Действующий архитектурный план](services/ai-secretary/current-plan-ai-secretary.png)

[Открыть PNG](services/ai-secretary/current-plan-ai-secretary.png) · [Редактировать в draw.io](services/ai-secretary/current-plan-ai-secretary.drawio)

</details>

<details>
<summary>analytics</summary>

![Аналитика · Действующий архитектурный план](services/analytics/current-plan-analytics.png)

[Открыть PNG](services/analytics/current-plan-analytics.png) · [Редактировать в draw.io](services/analytics/current-plan-analytics.drawio)

</details>

<details>
<summary>bff</summary>

![Web BFF · Текущая реализация](services/bff/current-implementation-bff.png)

[Открыть PNG](services/bff/current-implementation-bff.png) · [Редактировать в draw.io](services/bff/current-implementation-bff.drawio)

![Web BFF · Действующий архитектурный план](services/bff/current-plan-bff.png)

[Открыть PNG](services/bff/current-plan-bff.png) · [Редактировать в draw.io](services/bff/current-plan-bff.drawio)

</details>

<details>
<summary>crm</summary>

![CRM · Действующий архитектурный план](services/crm/current-plan-crm.png)

[Открыть PNG](services/crm/current-plan-crm.png) · [Редактировать в draw.io](services/crm/current-plan-crm.drawio)

</details>

<details>
<summary>investments</summary>

![Инвестиции · Действующий архитектурный план](services/investments/current-plan-investments.png)

[Открыть PNG](services/investments/current-plan-investments.png) · [Редактировать в draw.io](services/investments/current-plan-investments.drawio)

</details>

<details>
<summary>logistics</summary>

![Логистика · Действующий архитектурный план](services/logistics/current-plan-logistics.png)

[Открыть PNG](services/logistics/current-plan-logistics.png) · [Редактировать в draw.io](services/logistics/current-plan-logistics.drawio)

</details>

<details>
<summary>rental</summary>

![Аренда машин · Действующий архитектурный план](services/rental/current-plan-rental.png)

[Открыть PNG](services/rental/current-plan-rental.png) · [Редактировать в draw.io](services/rental/current-plan-rental.drawio)

</details>

<details>
<summary>tasks</summary>

![Задачи · Действующий архитектурный план](services/tasks/current-plan-tasks.png)

[Открыть PNG](services/tasks/current-plan-tasks.png) · [Редактировать в draw.io](services/tasks/current-plan-tasks.drawio)

</details>

## Сверка архитектуры

### Что разрешено показывать на схеме

У каждого блока, подписи и стрелки должно быть проверяемое основание. Это относится и к направлению связи, стеку, границам модулей и статусу реализации. Запрещено дорисовывать элементы по аналогии с соседним модулем, по типовой архитектуре или для визуальной полноты.

| Представление | Основание для отрисовки |
|---|---|
| Текущая реализация | Фактический код и действующая конфигурация. Для вызова проверить вызывающую и вызываемую стороны, для порта и адаптера — их подключение. Наличие каталога или интерфейса само по себе подтверждает только его наличие. |
| Действующий архитектурный план | Принятый архитектурный план или согласованное изменение к нему. Перенос детали из эталона в план требует основания в действующем плане. |
| Эталонный архитектурный план | Утверждённая владельцами редакция и явно согласованные ими поправки. До утверждения проект эталона сохраняет пометку «на рассмотрении». |

Перед экспортом сверить каждое добавленное или изменённое утверждение с его источником. Если основания нет, опустить деталь. Если от неё зависит архитектурное решение, вынести вопрос или предложение на обсуждение. Обнаруженное расхождение между реализацией, планом и эталоном сообщить владельцам по порядку ниже. Схожесть рисунков не служит основанием менять их содержание.

### После утверждения архитектурного решения

Когда владельцы утвердили изменение целевой архитектуры, отразите его в эталонном архитектурном плане в той же задаче. Это относится и к решению, которое сначала предложили в действующем архитектурном плане. Прямое подтверждение конкретного решения служит основанием обновить соответствующую часть эталона. Отдельная команда на отрисовку и готовая реализация для этого не требуются.

1. Зафиксируйте решение владельцев, дату и область действия. Если согласовано отступление только для отдельного выпуска, запишите границы отступления в действующем архитектурном плане. Пока предложение обсуждается, сохраняйте его статус.
2. Для изменения целевой архитектуры сверьте решение с эталонным архитектурным планом затронутого объекта. Если есть расхождение, исправьте исходник draw.io в пределах утверждённого решения, обновите редакцию и публикации. Откройте итоговый PNG и проверьте, что по нему видно принятое решение. При частичном утверждении схема в целом сохраняет пометку «На рассмотрении».
3. Сверьте затронутую часть действующего архитектурного плана с обновлённым эталонным архитектурным планом. Если она уже соответствует решению, зафиксируйте совпадение. Текущую реализацию сверяйте отдельно по коду и конфигурации.
4. В карточке укажите решение, ссылку на проверенное изображение и результат сверки. Утверждение решения и завершение обновления UML отмечайте отдельно, если публикация ещё ожидается.

### Когда проводить сверку

- **Эталонный архитектурный план** содержит ориентир для сверки. На нём отдельно указан статус решения владельцев. Для положений, которые ещё рассматриваются, указывать «сверка с эталоном ожидает решения владельцев». При принятии сохранить редакцию, дату, решение и ссылку на предыдущую редакцию в [решениях](../decisions.md). Для утверждённой части применять [порядок обновления эталона](#после-утверждения-архитектурного-решения). Для модуля можно сослаться на утверждённый эталон сервиса.
- **Действующий архитектурный план** отражает принятые решения. При подготовке черновика можно предложить другой подход. При расхождении сразу показать владельцам положение эталона, предложение, причину и последствия. Когда черновик готов, до принятия сверить его целиком с утверждённой редакцией эталона. При последующих изменениях сверять затронутую часть до принятия. После пересмотра эталона повторить сверку затронутых планов. Владельцы выбирают корректировку плана, отдельное разрешённое отступление или пересмотр эталона. Детали, оставленные открытыми, можно уточнять.
- **Текущая реализация** отражает код и рабочую конфигурацию. После каждой законченной правки определить, какие утверждения плана или схем затронуты. Если архитектурного влияния нет, этой оценки достаточно. Иначе сверить изменённое с принятой редакцией плана этапа по коду, конфигурации и применимым проверкам. При расхождении показать ожидаемое и фактическое, объяснить последствия и сразу сообщить владельцам. Отдельно отмечать запланированную работу будущих этапов. Обновить затронутые исходники и PNG в той же задаче, включая соседний уровень, если изменился его смысл. Смена языка сервиса влияет на схему, где указан его стек, даже при сохранении API.
- **Полная сверка этапа** проводится по [общему файлу этапов](../planning/implementation-plan.md). В нём указаны границы, принятая редакция, критерии и порядок приёмки.

### Объекты и детализация

Все UML лежат здесь. Обзор платформы хранится в `platform/`, сервис — в `services/<сервис>/`, модуль — в `services/<сервис>/modules/<модуль>/`. В заголовке указывать объект и представление. На обзоре платформы показывать каждый микросервис отдельным UML-компонентом. Состав для каждого представления определять по его источнику из таблицы выше. В карточке указывать название, язык и стек, затем краткое назначение в две-три строки. Сохранять направления связей. Если утверждённый план оставляет выбор интеграции или стека открытым, сохранять эту оговорку на схеме плана. Обзор платформы также показывает хранилища и внешние системы. На обзоре сервиса указывать его язык, HTTP-стек и хранилище, показывать границу сервиса, входящие модули с их назначением, внутренние порты и внешние зависимости. Страницы объектов ссылаются на исходник и превью.

Для каждого модуля с определёнными назначением и границами создавать исходник и PNG действующего архитектурного плана по правилам названий. По мере принятия решений показывать потребителей, домен, сценарии, порты и адаптеры. С первой реализацией добавлять исходник и PNG текущей реализации по коду. Имена файлов и функций нужны, когда они объясняют взаимодействие.

При проектировании или изменении сценария агент сам проверяет, зависит ли корректность от порядка действий, ожидания ответа или сбоя между шагами. Если зависит, создать или обновить редактируемую диаграмму последовательности, показать условие и сохранить PNG рядом. Уточнять у владельцев только недостающее решение о поведении продукта.

### Легенда и согласование новых обозначений

**Редакция 1 утверждена владельцами 26 ноября 2026 года.** [Решение D34](../decisions.md#26-ноября-2026--легенда-архитектурных-uml). [Посмотреть визуальную таблицу](notation.png) · [Открыть исходник в draw.io](notation.drawio). Таблица показывает фигуры на примерах Neiroot. В Neiroot внутренний модуль обозначаем прямоугольником с двумя выступами слева (Module), пользовательские разделы — списком под заголовком «Разделы интерфейса» внутри фигуры модуля, логическую базу — цилиндром. Это соглашения проекта. Микросервис обозначаем карточкой Component с маленьким значком в правом верхнем углу. Основания для обозначений: [UML 2.5.1](https://www.omg.org/spec/UML/2.5.1), [фигуры draw.io](https://www.drawio.com/docs/diagram-types/uml/component-diagrams/), [предоставляемый и требуемый интерфейсы](https://www.ibm.com/docs/en/dma?topic=diagrams-interfaces).

![Легенда UML · редакция 1](notation.png)

[Открыть PNG](notation.png) · [Редактировать в draw.io](notation.drawio)

Порядок согласования применяется ко всем трём представлениям архитектуры.

1. Для нового объекта сначала найти в утверждённой легенде обозначение с тем же смыслом. Например, для нового микросервиса взять карточку компонента и вписать его название, стек и назначение. Повторное согласование фигуры в таком случае не требуется.
2. Если появился новый **смысл** элемента или связи, изменяется значение знакомого знака либо нужен новый вид диаграммы, подготовить отдельный пример для согласования. Указать, что требуется показать, почему существующей легенды недостаточно, как читать предложенный знак или диаграмму и где применять. Показать владельцам пример в PNG с объектами проекта. Привести источник UML, а для собственного обозначения явно указать его статус.
3. До решения владельцев использовать новое обозначение только в черновом примере. При замечаниях исправить пример и показать его повторно. При отклонении сохранить действующую легенду.
4. После явного утверждения владельцами обновить редактируемую легенду и PNG, зафиксировать редакцию, дату, основание и область применения в [решениях](../decisions.md). Проверить затронутые схемы реализации, плана и эталона. Если вместе с обозначением владельцы утвердили архитектурное решение, применить [порядок обновления эталона](#после-утверждения-архитектурного-решения).

## Работа через официальный draw.io MCP

Партнёру достаточно подключения к официальному MCP и браузера. На компьютере со своим профилем Codex подключить сервер один раз командой `codex mcp add drawio --url https://mcp.draw.io/mcp`. Проверить адрес командой `codex mcp get drawio`. Если в текущем чате инструменты ещё не появились, открыть новый чат. [Официальный сервер и возможности просмотрщика](https://github.com/jgraph/drawio-mcp/tree/main/mcp-app-server).

Создать схему через MCP. Для правки существующей схемы использовать актуальный файл из репозитория. В клиенте с поддержкой скачивания выбрать **Download .drawio** и **Download PNG** в меню просмотрщика. Если клиент показывает ссылку, открыть схему в веб-редакторе draw.io, сохранить исходник на устройство и экспортировать PNG. Поместить оба файла рядом в репозитории под одним базовым именем, например `current-implementation-core.drawio` и `current-implementation-core.png`.

### Сохранение PNG агентом без Desktop

Для автоматического сохранения PNG из ответа `create_diagram` использовать [проектный экспортёр MCP](export-mcp-png.cjs). Он открывает официальный просмотрщик в Chrome, передаёт подписи как строки Unicode и получает файл через **Download PNG**. HTML клиента и просмотрщика подаётся в UTF-8.

1. Сохранить результат вызова `create_diagram` в UTF-8 как `result.json`. Подходит объект с полем `content` или ответ с этим объектом в поле `result`.
2. У официального сервера прочитать через `resources/read` ресурс из поля `_meta.ui.resourceUri` инструмента `create_diagram`. Сохранить `contents[0].text` как `viewer.html` в UTF-8. Оба промежуточных файла можно держать в персональной рабочей области.
3. Запустить из корня проекта команду ниже, подставив пути к полученным файлам и итоговому PNG. Нужны Chrome и закреплённые зависимости тестов web (`npm ci --prefix apps/web` при первом запуске).

```sh
node docs/diagrams/export-mcp-png.cjs result.json viewer.html diagram.png
```

## Проверить Desktop перед локальным экспортом

Только перед запуском команды `export-drawio.cjs` для экспорта через Desktop проверить его версию **на компьютере, который выполнит экспорт**. Из корня репозитория выполнить:

```sh
node docs/diagrams/export-drawio.cjs --check
```

Проект использует **draw.io Desktop 29.6.6**. Для нестандартного расположения задать переменной окружения `DRAWIO_BIN` путь к исполняемому файлу. На Linux для экспорта требуется графический сеанс. [Официальные сборки для Windows, macOS и Linux](https://github.com/jgraph/drawio-desktop/releases/tag/v29.6.6).

- Если версия совпадает, приступить к задаче.
- Если программа отсутствует, назвать партнёру требуемую версию. Если установлена другая версия, назвать найденную версию и объяснить, на какую её потребуется заменить.
- В обоих случаях дать ссылку на официальный пакет для ОС и архитектуры компьютера и предложить два варианта: самостоятельную установку или установку агентом. Агент скачивает и устанавливает пакет только после явного разрешения партнёра для этого компьютера.
- После установки любым способом повторить проверку и продолжить задачу.

## Редактировать

Открыть исходник в draw.io. В меню **Больше фигур → Программное обеспечение** включить библиотеки **UML** и **UML 2.5**. Выбрать фигуры по типу диаграммы. Для архитектуры использовать обозначения компонентов и пакетов, подписывать назначение связей и прикреплять концы соединителей к фигурам. Заполненный ромб композиции ставится у целого, стрелка зависимости направлена к компоненту, от которого зависит источник.

На схемах платформы и ядра сохранить тёмное оформление. После правок проверить подписи, направление стрелок и границы вложенных модулей. Сохранить исходник и обновить PNG. Для действующих планов платформы и ядра также обновить PDF проектной командой на компьютере, где подготовлен Desktop.

## Локальный экспорт из репозитория

Из корня репозитория обновить PNG, SVG и одностраничные PDF действующих планов платформы и ядра одной командой:

```sh
node docs/diagrams/export-drawio.cjs
```

Для одного файла передать его путь, например `node docs/diagrams/export-drawio.cjs docs/diagrams/platform/current-plan-platform.drawio`. Для другой UML-диаграммы команда создаст одноимённый PNG рядом с исходником. Хранить каждую схему на одной странице, чтобы PNG показывал её целиком.

Открыть обновлённые изображения и проверить кириллицу, видимость подписей, стрелок и краёв схемы. Сдавать исходник и полученные из него изображения вместе.

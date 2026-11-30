# UML-диаграммы

Все UML-диаграммы проекта создаём и редактируем в draw.io. Исходник — файл `.drawio`. Рядом сохраняем одноимённый PNG для просмотра. [Полная инструкция скилла neiroot-uml](skill.md) использует правила этого каталога и действующую легенду.

## Каталог схем

При добавлении или обновлении схемы встраивайте PNG в раздел объекта на этой странице. Рядом размещайте ссылки на полноразмерный PNG и редактируемый файл draw.io. Со страницы архитектуры, сервиса или модуля ведите ссылку к этому разделу. Перед сдачей откройте каталог в режиме просмотра Markdown и убедитесь, что рисунок виден прямо здесь.

| Объект | Действующий план | Реализация | Проект эталона на рассмотрении |
|---|---|---|---|
| Платформа | [draw.io](platform/plan.drawio) · [PNG](platform/plan.png) | [draw.io](platform/current.drawio) · [PNG](platform/current.png) | [draw.io](platform/reference-proposal-detailed.drawio) · [PNG](platform/reference-proposal-detailed.png) |
| [Core — просмотр трёх схем](#схемы-core) | [draw.io](services/core/plan.drawio) · [PNG](services/core/plan.png) | [draw.io](services/core/current.drawio) · [PNG](services/core/current.png) | [draw.io](services/core/reference-proposal-detailed.drawio) · [PNG](services/core/reference-proposal-detailed.png) |
| BFF | [draw.io](services/bff/plan.drawio) · [PNG](services/bff/plan.png) | [draw.io](services/bff/current.drawio) · [PNG](services/bff/current.png) | — |
| company | [draw.io](services/core/modules/company/plan.drawio) · [PNG](services/core/modules/company/plan.png) | [draw.io](services/core/modules/company/current.drawio) · [PNG](services/core/modules/company/current.png) | — |
| money | [draw.io](services/core/modules/money/plan.drawio) · [PNG](services/core/modules/money/plan.png) | — | — |
| sales | [draw.io](services/core/modules/sales/plan.drawio) · [PNG](services/core/modules/sales/plan.png) | — | — |
| settings | [draw.io](services/core/modules/settings/plan.drawio) · [PNG](services/core/modules/settings/plan.png) | [draw.io](services/core/modules/settings/current.drawio) · [PNG](services/core/modules/settings/current.png) | — |
| ai-analyst | [draw.io](services/ai-analyst/plan.drawio) · [PNG](services/ai-analyst/plan.png) | — | — |
| ai-marketer | [draw.io](services/ai-marketer/plan.drawio) · [PNG](services/ai-marketer/plan.png) | — | — |
| ai-sales | [draw.io](services/ai-sales/plan.drawio) · [PNG](services/ai-sales/plan.png) | — | — |
| ai-secretary | [draw.io](services/ai-secretary/plan.drawio) · [PNG](services/ai-secretary/plan.png) | — | — |
| analytics | [draw.io](services/analytics/plan.drawio) · [PNG](services/analytics/plan.png) | — | — |
| crm | [draw.io](services/crm/plan.drawio) · [PNG](services/crm/plan.png) | — | — |
| investments | [draw.io](services/investments/plan.drawio) · [PNG](services/investments/plan.png) | — | — |
| logistics | [draw.io](services/logistics/plan.drawio) · [PNG](services/logistics/plan.png) | — | — |
| rental | [draw.io](services/rental/plan.drawio) · [PNG](services/rental/plan.png) | — | — |
| tasks | [draw.io](services/tasks/plan.drawio) · [PNG](services/tasks/plan.png) | — | — |

[Последовательность сохранения личного меню](services/core/modules/settings/navigation-save-current.png) · [draw.io](services/core/modules/settings/navigation-save-current.drawio).

**Публикации действующего плана.** Платформа — [PNG](platform/plan.png) и [PDF](../../output/pdf/neiroot-saas-architecture.pdf). Core — [PNG](services/core/plan.png) и [PDF](../../output/pdf/neiroot-core-architecture.pdf). Исходники указаны в столбце «Действующий план».

**История переноса.** [Платформа v0.9](architecture.drawio) и [Core v0.3](core-architecture.drawio) сохраняют прежний обзор с предложениями и целевыми зависимостями. В плане платформы возможная связь AI-продажника с арендой оставлена открытой. Средства кеширования, мониторинга, резервирования и поставщик S3 уточняются на профильном этапе. Основания для планов — [архитектура](../architecture.md), [состав Core](../core-architecture.md), [решения](../decisions.md) и [модель графа company](../services/core/modules/company/ecosystem-graph.md). Для реализации сверять [Compose](../../compose.yml), [сборку модулей Core](../../services/core/main.go), [BFF](../../services/bff/main.go) и миграции. У money и sales пока есть пакеты и схемы БД, прикладные сценарии отложены.

## Схемы платформы

Редакция схем от 27 ноября подготовлена к рассмотрению на этапе 0. Решение владельцев о приёмке ещё не получено. [Личная структура и полномочия в предприятии](../api/enterprise-access-v2.md) · [Статус этапа](../work/ecosystem-architecture.md). Векторные публикации — [платформа](platform/plan.svg) и [ядро](services/core/plan.svg).

<details>
<summary>Платформа · Реализация</summary>

![Платформа · Реализация](platform/current.png)

[Открыть PNG](platform/current.png) · [Редактировать в draw.io](platform/current.drawio)

</details>

<details>
<summary>Платформа · Действующий архитектурный план</summary>

![Платформа · Действующий архитектурный план](platform/plan.png)

[Открыть PNG](platform/plan.png) · [Редактировать в draw.io](platform/plan.drawio)

</details>

<details>
<summary>Платформа · Проект эталона · редакция 1</summary>

![Платформа · Проект эталона · редакция 1](platform/reference-proposal-detailed.png)

[Открыть PNG](platform/reference-proposal-detailed.png) · [Редактировать в draw.io](platform/reference-proposal-detailed.drawio)

</details>

## Схемы Core

**Этап 2 · прекращение последнего назначения.** [Редактировать последовательность](services/core/revoke-access-plan.drawio) · [Открыть PNG](services/core/revoke-access-plan.png).

![Увольнение при недоступном реестре](services/core/revoke-access-plan.png)

### Реализация Core

![Реализация Core — модули и разделы интерфейса, порты и адаптеры справочников company и личного меню settings](services/core/current.png)

[Открыть PNG](services/core/current.png) · [Редактировать в draw.io](services/core/current.drawio)

Подробные схемы реализации модулей — [company](services/core/modules/company/current.png) и [settings](services/core/modules/settings/current.png). Сборку сценариев и адаптеров обоих модулей показывает [точка входа Core](../../services/core/main.go).

### Действующий план Core

![Действующий план Core — модули, разделы и зависимости](services/core/plan.png)

[Открыть PNG](services/core/plan.png) · [Редактировать в draw.io](services/core/plan.drawio)

### Проект эталона Core

![Проект эталона Core для рассмотрения владельцами](services/core/reference-proposal-detailed.png)

[Открыть PNG](services/core/reference-proposal-detailed.png) · [Редактировать в draw.io](services/core/reference-proposal-detailed.drawio)

## Схемы модулей Core

<details>
<summary>Моя экосистема · company</summary>

![Моя экосистема · Реализация](services/core/modules/company/current.png)

[Открыть PNG](services/core/modules/company/current.png) · [Редактировать в draw.io](services/core/modules/company/current.drawio)

![Техническая реализация предприятий, сотрудников и организаций](services/core/modules/company/technical-current.png)

[Открыть техническую схему в PNG](services/core/modules/company/technical-current.png) · [Редактировать в draw.io](services/core/modules/company/technical-current.drawio)

![Моя экосистема · Действующий план](services/core/modules/company/plan.png)

[Открыть PNG](services/core/modules/company/plan.png) · [Редактировать в draw.io](services/core/modules/company/plan.drawio)

</details>

<details>
<summary>money</summary>

![Деньги · Действующий план](services/core/modules/money/plan.png)

[Открыть PNG](services/core/modules/money/plan.png) · [Редактировать в draw.io](services/core/modules/money/plan.drawio)

</details>

<details>
<summary>sales</summary>

![Продажи · Действующий план](services/core/modules/sales/plan.png)

[Открыть PNG](services/core/modules/sales/plan.png) · [Редактировать в draw.io](services/core/modules/sales/plan.drawio)

</details>

<details>
<summary>settings</summary>

![Настройки · Реализация](services/core/modules/settings/current.png)

[Открыть PNG](services/core/modules/settings/current.png) · [Редактировать в draw.io](services/core/modules/settings/current.drawio)

![Настройки · Действующий план](services/core/modules/settings/plan.png)

[Открыть PNG](services/core/modules/settings/plan.png) · [Редактировать в draw.io](services/core/modules/settings/plan.drawio)

![Сохранение порядка меню · Реализация](services/core/modules/settings/navigation-save-current.png)

[Открыть PNG](services/core/modules/settings/navigation-save-current.png) · [Редактировать в draw.io](services/core/modules/settings/navigation-save-current.drawio)

</details>

## Схемы остальных сервисов

<details>
<summary>ai-analyst</summary>

![AI-аналитик · Действующий план](services/ai-analyst/plan.png)

[Открыть PNG](services/ai-analyst/plan.png) · [Редактировать в draw.io](services/ai-analyst/plan.drawio)

</details>

<details>
<summary>ai-marketer</summary>

![AI-маркетолог · Действующий план](services/ai-marketer/plan.png)

[Открыть PNG](services/ai-marketer/plan.png) · [Редактировать в draw.io](services/ai-marketer/plan.drawio)

</details>

<details>
<summary>ai-sales</summary>

![AI-продажник · Действующий план](services/ai-sales/plan.png)

[Открыть PNG](services/ai-sales/plan.png) · [Редактировать в draw.io](services/ai-sales/plan.drawio)

</details>

<details>
<summary>ai-secretary</summary>

![AI-секретарь · Действующий план](services/ai-secretary/plan.png)

[Открыть PNG](services/ai-secretary/plan.png) · [Редактировать в draw.io](services/ai-secretary/plan.drawio)

</details>

<details>
<summary>analytics</summary>

![Аналитика · Действующий план](services/analytics/plan.png)

[Открыть PNG](services/analytics/plan.png) · [Редактировать в draw.io](services/analytics/plan.drawio)

</details>

<details>
<summary>bff</summary>

![Web BFF · Реализация](services/bff/current.png)

[Открыть PNG](services/bff/current.png) · [Редактировать в draw.io](services/bff/current.drawio)

![Web BFF · Действующий план](services/bff/plan.png)

[Открыть PNG](services/bff/plan.png) · [Редактировать в draw.io](services/bff/plan.drawio)

</details>

<details>
<summary>crm</summary>

![CRM · Действующий план](services/crm/plan.png)

[Открыть PNG](services/crm/plan.png) · [Редактировать в draw.io](services/crm/plan.drawio)

</details>

<details>
<summary>investments</summary>

![Инвестиции · Действующий план](services/investments/plan.png)

[Открыть PNG](services/investments/plan.png) · [Редактировать в draw.io](services/investments/plan.drawio)

</details>

<details>
<summary>logistics</summary>

![Логистика · Действующий план](services/logistics/plan.png)

[Открыть PNG](services/logistics/plan.png) · [Редактировать в draw.io](services/logistics/plan.drawio)

</details>

<details>
<summary>rental</summary>

![Аренда машин · Действующий план](services/rental/plan.png)

[Открыть PNG](services/rental/plan.png) · [Редактировать в draw.io](services/rental/plan.drawio)

</details>

<details>
<summary>tasks</summary>

![Задачи · Действующий план](services/tasks/plan.png)

[Открыть PNG](services/tasks/plan.png) · [Редактировать в draw.io](services/tasks/plan.drawio)

</details>

## Сверка архитектуры

### Что разрешено показывать на схеме

У каждого блока, подписи и стрелки должно быть проверяемое основание. Это относится и к направлению связи, стеку, границам модулей и статусу реализации. Запрещено дорисовывать элементы по аналогии с соседним модулем, по типовой архитектуре или для визуальной полноты.

| Представление | Основание для отрисовки |
|---|---|
| Реализация (`current`) | Фактический код и действующая конфигурация. Для вызова проверить вызывающую и вызываемую стороны, для порта и адаптера — их подключение. Наличие каталога или интерфейса само по себе подтверждает только его наличие. |
| Действующий план (`plan`) | Принятый архитектурный план или согласованное изменение к нему. Перенос детали из эталона в план требует основания в действующем плане. |
| Эталон (`reference`) | Утверждённая владельцами редакция и явно согласованные ими поправки. До утверждения проект эталона сохраняет пометку «на рассмотрении». |

Перед экспортом сверить каждое добавленное или изменённое утверждение с его источником. Если основания нет, опустить деталь. Если от неё зависит архитектурное решение, вынести вопрос или предложение на обсуждение. Обнаруженное расхождение между реализацией, планом и эталоном сообщить владельцам по порядку ниже. Схожесть рисунков не служит основанием менять их содержание.

### Когда проводить сверку

- **Эталон** (`reference.drawio`) содержит утверждённый владельцами ориентир. Первые проекты помечены `reference-proposal`. До явного утверждения указывать «сверка с эталоном ожидает решения владельцев». При принятии сохранить редакцию, дату, решение и ссылку на предыдущую редакцию в [решениях](../decisions.md). Изменять эталон только по прямому указанию владельцев. Для модуля можно сослаться на утверждённый эталон сервиса.
- **Действующий план** (`plan.drawio`) отражает принятые решения. При подготовке черновика можно предложить другой подход. При расхождении сразу показать владельцам положение эталона, предложение, причину и последствия. Когда черновик готов, до принятия сверить его целиком с утверждённой редакцией эталона. При последующих изменениях сверять затронутую часть до принятия. После пересмотра эталона повторить сверку затронутых планов. Владельцы выбирают корректировку плана, отдельное разрешённое отступление или пересмотр эталона. Детали, оставленные открытыми, можно уточнять.
- **Реализация** (`current.drawio`) отражает код и рабочую конфигурацию. После каждой законченной правки определить, какие утверждения плана или схем затронуты. Если архитектурного влияния нет, этой оценки достаточно. Иначе сверить изменённое с принятой редакцией плана этапа по коду, конфигурации и применимым проверкам. При расхождении показать ожидаемое и фактическое, объяснить последствия и сразу сообщить владельцам. Отдельно отмечать запланированную работу будущих этапов. Обновить затронутые исходники и PNG в той же задаче, включая соседний уровень, если изменился его смысл. Смена языка сервиса влияет на схему, где указан его стек, даже при сохранении API.
- **Полная сверка этапа** проводится по [общему файлу этапов](../implementation-plan.md). В нём указаны границы, принятая редакция, критерии и порядок приёмки.

### Объекты и детализация

Все UML лежат здесь. Обзор платформы хранится в `platform/`, сервис — в `services/<сервис>/`, модуль — в `services/<сервис>/modules/<модуль>/`. В заголовке указывать объект и представление. На обзоре платформы показывать каждый микросервис отдельным UML-компонентом. Состав для каждого представления определять по его источнику из таблицы выше. В карточке указывать название, язык и стек, затем краткое назначение в две-три строки. Сохранять направления связей. Если утверждённый план оставляет выбор интеграции или стека открытым, сохранять эту оговорку на схеме плана. Обзор платформы также показывает хранилища и внешние системы. На обзоре сервиса указывать его язык, HTTP-стек и хранилище, показывать границу сервиса, входящие модули с их назначением, внутренние порты и внешние зависимости. Страницы объектов ссылаются на исходник и превью.

Для каждого модуля с определёнными назначением и границами сразу создавать пару `plan.drawio` и `plan.png`. По мере принятия решений показывать потребителей, домен, сценарии, порты и адаптеры. С первой реализацией создавать `current.drawio` и `current.png` по коду. Имена файлов и функций нужны, когда они объясняют взаимодействие.

При проектировании или изменении сценария агент сам проверяет, зависит ли корректность от порядка действий, ожидания ответа или сбоя между шагами. Если зависит, создать или обновить редактируемую диаграмму последовательности, показать условие и сохранить PNG рядом. Уточнять у владельцев только недостающее решение о поведении продукта.

### Легенда и согласование новых обозначений

**Редакция 1 утверждена владельцами 26 ноября 2026 года.** [Решение D34](../decisions.md#26-ноября-2026--легенда-архитектурных-uml). [Посмотреть визуальную таблицу](notation.png) · [Открыть исходник в draw.io](notation.drawio). Таблица показывает фигуры на примерах Neiroot. В Neiroot внутренний модуль обозначаем прямоугольником с двумя выступами слева (Module), пользовательские разделы — списком под заголовком «Разделы интерфейса» внутри фигуры модуля, логическую базу — цилиндром. Это соглашения проекта. Микросервис обозначаем карточкой Component с маленьким значком в правом верхнем углу. Основания для обозначений: [UML 2.5.1](https://www.omg.org/spec/UML/2.5.1), [фигуры draw.io](https://www.drawio.com/docs/diagram-types/uml/component-diagrams/), [предоставляемый и требуемый интерфейсы](https://www.ibm.com/docs/en/dma?topic=diagrams-interfaces).

![Легенда UML · редакция 1](notation.png)

[Открыть PNG](notation.png) · [Редактировать в draw.io](notation.drawio)

Порядок согласования применяется ко всем трём представлениям архитектуры.

1. Для нового объекта сначала найти в утверждённой легенде обозначение с тем же смыслом. Например, для нового микросервиса взять карточку компонента и вписать его название, стек и назначение. Повторное согласование фигуры в таком случае не требуется.
2. Если появился новый **смысл** элемента или связи, изменяется значение знакомого знака либо нужен новый вид диаграммы, подготовить отдельный пример для согласования. Указать, что требуется показать, почему существующей легенды недостаточно, как читать предложенный знак или диаграмму и где применять. Показать владельцам пример в PNG с объектами проекта. Привести источник UML, а для собственного обозначения явно указать его статус.
3. До решения владельцев использовать новое обозначение только в черновом примере. При замечаниях исправить пример и показать его повторно. При отклонении сохранить действующую легенду.
4. После явного утверждения владельцами обновить редактируемую легенду и PNG, зафиксировать редакцию, дату, основание и область применения в [решениях](../decisions.md). Проверить затронутые схемы реализации, плана и эталона. Изменение содержания эталона требует отдельного решения владельцев.

## Работа через официальный draw.io MCP

Партнёру достаточно подключения к официальному MCP и браузера. На компьютере со своим профилем Codex подключить сервер один раз командой `codex mcp add drawio --url https://mcp.draw.io/mcp`. Проверить адрес командой `codex mcp get drawio`. Если в текущем чате инструменты ещё не появились, открыть новый чат. [Официальный сервер и возможности просмотрщика](https://github.com/jgraph/drawio-mcp/tree/main/mcp-app-server).

Создать схему через MCP. Для правки существующей схемы использовать актуальный файл из репозитория. В клиенте с поддержкой скачивания выбрать **Download .drawio** и **Download PNG** в меню просмотрщика. Если клиент показывает ссылку, открыть схему в веб-редакторе draw.io, сохранить исходник на устройство и экспортировать PNG. Поместить оба файла рядом в репозитории под одним базовым именем, например `current.drawio` и `current.png`.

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

Для одного файла передать его путь, например `node docs/diagrams/export-drawio.cjs docs/diagrams/platform/plan.drawio`. Для другой UML-диаграммы команда создаст одноимённый PNG рядом с исходником. Хранить каждую схему на одной странице, чтобы PNG показывал её целиком.

Открыть обновлённые изображения и проверить кириллицу, видимость подписей, стрелок и краёв схемы. Сдавать исходник и полученные из него изображения вместе.

# BFF

**Действующий архитектурный план BFF** · [draw.io](../../diagrams/services/bff/current-plan-bff.drawio) · [PNG](../../diagrams/services/bff/current-plan-bff.png)

**Текущая реализация — Web BFF · API v1** · [draw.io](../../diagrams/services/bff/current-implementation-v1-bff.drawio) · [PNG](../../diagrams/services/bff/current-implementation-v1-bff.png)

Go-сервис обслуживает браузерную сессию, взаимодействует с Keycloak и проксирует прикладные запросы API v1 в Core. Выбранная экосистема хранится в сессии BFF. Для записи защищённые маршруты проверяют Origin и CSRF. Гостевой маршрут проверки приглашения доступен без сессии и проверяет Origin. Бизнес-правила и проверку доступа к данным выполняет сервис-владелец.

По целевому плану сессия BFF подтверждает личность. Предприятие для операции задаётся маршрутом запроса, поэтому вкладки А и Б работают независимо. Путь личного списка и поведение прямой ссылки при недоступном реестре описаны в [контракте v2](../../api/enterprise-access-v2.md).

[Точка входа и маршруты](../../../services/bff/main.go) · [Модель доступа](../../access-model.md) · [Правила серверной разработки](../../backend.md) · [Список сотрудников через BFF](../../interactions/list-employees.md).

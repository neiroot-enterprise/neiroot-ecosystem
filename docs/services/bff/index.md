# BFF

**Действующий архитектурный план BFF** · [draw.io](../../diagrams/services/bff/current-plan-bff.drawio) · [PNG](../../diagrams/services/bff/current-plan-bff.png)

**Текущая реализация BFF** · [draw.io](../../diagrams/services/bff/current-implementation-bff.drawio) · [PNG](../../diagrams/services/bff/current-implementation-bff.png)

Работающий Go-сервис обслуживает браузерную сессию, взаимодействует с Keycloak и проксирует прикладные HTTP-запросы в Core. Данные сессии и токены принадлежат BFF. Для операций записи применяются проверки происхождения запроса и CSRF. Бизнес-правила и проверку доступа к данным выполняет сервис-владелец.

По целевому плану сессия BFF подтверждает личность. Предприятие для операции задаётся маршрутом запроса, поэтому вкладки А и Б работают независимо. Путь личного списка и поведение прямой ссылки при недоступном реестре описаны в [контракте v2](../../api/enterprise-access-v2.md).

[Точка входа и маршруты](../../../services/bff/main.go) · [Модель доступа](../../access-model.md) · [Правила серверной разработки](../../backend.md) · [Список сотрудников через BFF](../../interactions/list-employees.md).

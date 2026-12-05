<#macro content>
  <#-- Expose Keycloak's own restart URL without parsing the parent button's inline script. -->
  <#if auth?has_content && auth.showUsername() && !auth.showResetCredentials()>
    <span hidden id="neiroot-restart" data-url="${url.loginRestartFlowUrl}"></span>
  </#if>
</#macro>

<#macro content>
  <span hidden id="neiroot-login-validation"
    data-username="${msg('neirootUsernameRequired')}"
    data-password="${msg('neirootPasswordRequired')}"
    data-short-password="${msg('neirootPasswordTooShort')}"
    data-phone="${msg('neirootPhoneIncomplete')}"
    data-email="${msg('neirootEmailInvalid')}"></span>
  <#-- Expose Keycloak's own restart URL without parsing the parent button's inline script. -->
  <#if auth?has_content && auth.showUsername() && !auth.showResetCredentials()>
    <span hidden id="neiroot-restart" data-url="${url.loginRestartFlowUrl}"></span>
  </#if>
  <#-- Only a rejected credential pair belongs to both inputs. -->
  <#if messagesPerField?? && messagesPerField.existsError('username', 'password')>
    <#assign reason = messagesPerField.getFirstError('username', 'password')>
    <#if reason == msg('invalidUserMessage') || reason == msg('invalidUsernameOrPasswordMessage')>
      <span hidden id="neiroot-credential-message">${msg('neirootCredentialError')}</span>
    </#if>
  </#if>
</#macro>

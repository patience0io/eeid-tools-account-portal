// Optional API that lets customers change their username or sign-in email.
// Read docs/IDENTITY-CHANGES.md first: it holds a permission over every user in the external tenant.

@description('Azure region. Must support Flex Consumption.')
param location string

@description('Function app name. Must be globally unique.')
param functionAppName string

@description('External tenant ID GUID.')
param externalTenantId string

@description('Host the portal signs in on, for example login.contoso.com.')
param authorityHost string

@description('Client ID of the portal SPA, the only app allowed to call this API.')
param portalClientId string

@description('Client ID printed by scripts/Register-IdentityApi.ps1.')
param apiClientId string

@description('Front Door ID of the profile in front of this API. Requests from anywhere else are refused.')
param frontDoorId string

@description('Exact portal origin allowed by CORS.')
param portalOrigin string

@description('Mailbox that sends customer email, for example no-reply@contoso.com. It must be in the tenant this subscription uses. Access is granted in Exchange, not here.')
param emailSender string

@description('How customers can reach support. Included in security notices.')
param supportContact string

@description('Name shown in customer emails.')
param portalName string

@description('Look of customer emails: the name of a file in identity-api/templates, without .html.')
param emailTemplate string = 'elegant'

@description('Allow Email one-time passcode accounts to change their address. Test in a lab tenant first.')
param allowEmailOtp bool = false

@description('Also update the mail property, which other apps may read.')
param syncMail bool = false

@description('Let customers who sign in with emailed codes ask support for a password. Read docs/PASSWORD-CONVERSION.md first.')
@allowed([
  'off'
  'request'
])
#disable-next-line secure-secrets-in-params // A setting, not a password.
param passwordConversion string = 'off'

@description('Mailbox that receives those requests. Required when passwordConversion is request.')
param supportEmail string = ''

@description('Certificate in the Key Vault that the API signs in with. Change it to move to a renewed certificate.')
param certificateName string = 'identity-api'

param logAnalyticsName string

var suffix = uniqueString(resourceGroup().id, functionAppName)
var deploymentContainer = 'deployments'
var tableName = 'identitychanges'
var roles = {
  blobOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  tableContributor: '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'
  cryptoUser: '12338af0-0e69-4776-bea7-57ae8d297424'
  certificateUser: 'db79e9a7-68ee-4b58-9aeb-b90e7c24fcba'
  metricsPublisher: '3913510d-42f4-4e42-8a64-420c390055eb'
}

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = {
  name: logAnalyticsName
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: '${functionAppName}-insights'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
    DisableLocalAuth: true
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'identity${take(suffix, 13)}'
  location: location
  kind: 'StorageV2'
  sku: {
    name: 'Standard_LRS'
  }
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }

  resource blobs 'blobServices' = {
    name: 'default'

    resource container 'containers' = {
      name: deploymentContainer
    }
  }

  resource tables 'tableServices' = {
    name: 'default'

    resource table 'tables' = {
      name: tableName
    }
  }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'identity-${take(suffix, 13)}'
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    enablePurgeProtection: true
  }
}

resource vaultAudit 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'audit'
  scope: vault
  properties: {
    workspaceId: logAnalytics.id
    logs: [
      {
        category: 'AuditEvent'
        enabled: true
      }
    ]
  }
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: '${functionAppName}-plan'
  location: location
  kind: 'functionapp'
  sku: {
    name: 'FC1'
    tier: 'FlexConsumption'
  }
  properties: {
    reserved: true
  }
}

resource app 'Microsoft.Web/sites@2024-04-01' = {
  name: functionAppName
  location: location
  kind: 'functionapp,linux'
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${deploymentContainer}'
          authentication: {
            type: 'SystemAssignedIdentity'
          }
        }
      }
      runtime: {
        name: 'node'
        version: '24'
      }
      scaleAndConcurrency: {
        maximumInstanceCount: 40
        instanceMemoryMB: 2048
      }
    }
    siteConfig: {
      minTlsVersion: '1.2'
      // Only this Front Door profile may call the API. The service tag alone would admit
      // anyone's Front Door, and the header alone could be forged, so both are required.
      ipSecurityRestrictionsDefaultAction: 'Deny'
      ipSecurityRestrictions: [
        {
          name: 'FrontDoorOnly'
          priority: 100
          action: 'Allow'
          tag: 'ServiceTag'
          ipAddress: 'AzureFrontDoor.Backend'
          headers: {
            'x-azure-fdid': [
              frontDoorId
            ]
          }
        }
      ]
      // Publishing uses a separate site that requires an Entra sign-in.
      scmIpSecurityRestrictionsUseMain: false
      cors: {
        allowedOrigins: [
          portalOrigin
        ]
        supportCredentials: false
      }
    }
  }

  resource settings 'config' = {
    name: 'appsettings'
    properties: {
      AzureWebJobsStorage__accountName: storage.name
      APPLICATIONINSIGHTS_CONNECTION_STRING: insights.properties.ConnectionString
      APPLICATIONINSIGHTS_AUTHENTICATION_STRING: 'Authorization=AAD'
      FRONT_DOOR_ID: frontDoorId
      TENANT_ID: externalTenantId
      AUTHORITY_HOST: authorityHost
      PORTAL_CLIENT_ID: portalClientId
      API_CLIENT_ID: apiClientId
      KEY_VAULT_URL: vault.properties.vaultUri
      CERTIFICATE_NAME: certificateName
      TABLE_ENDPOINT: storage.properties.primaryEndpoints.table
      EMAIL_SENDER: emailSender
      SUPPORT_CONTACT: supportContact
      PORTAL_NAME: portalName
      EMAIL_TEMPLATE: emailTemplate
      ALLOW_EMAIL_OTP: allowEmailOtp ? 'true' : 'false'
      SYNC_MAIL: syncMail ? 'true' : 'false'
      PASSWORD_CONVERSION: passwordConversion
      SUPPORT_EMAIL: supportEmail
    }
  }

  // Publish with an Entra sign-in only. Username and password publishing stays off.
  resource scmPublishing 'basicPublishingCredentialsPolicies' = {
    name: 'scm'
    properties: {
      allow: false
    }
  }

  resource ftpPublishing 'basicPublishingCredentialsPolicies' = {
    name: 'ftp'
    properties: {
      allow: false
    }
  }
}

resource storageRoles 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for role in [roles.blobOwner, roles.tableContributor]: {
    name: guid(storage.id, app.id, role)
    scope: storage
    properties: {
      principalId: app.identity.principalId
      principalType: 'ServicePrincipal'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role)
    }
  }
]

// Sign with the key and read the certificate. The certificate's key is created as non-exportable.
resource vaultRoles 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for role in [roles.cryptoUser, roles.certificateUser]: {
    name: guid(vault.id, app.id, role)
    scope: vault
    properties: {
      principalId: app.identity.principalId
      principalType: 'ServicePrincipal'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role)
    }
  }
]

resource metricsRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(insights.id, app.id, roles.metricsPublisher)
  scope: insights
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.metricsPublisher)
  }
}

output functionAppName string = app.name
output hostName string = app.properties.defaultHostName
output keyVaultName string = vault.name
output certificateName string = certificateName
// Exchange needs this to limit the app to its mailbox.
output principalId string = app.identity.principalId

@description('The Front Door profile to add the rules to')
param frontDoorProfileName string

@description('Exact SPA origin allowed to read credential-API responses')
param corsAllowedOrigin string

@description('Set true only if features.passwordChange is enabled in portalConfig.js (adds PUT to CORS methods).')
param enablePasswordChange bool = false

var allowedHeaders = 'Authorization, Content-Type, Accept, client-request-id, x-client-sku, x-client-ver, x-client-os, x-client-cpu, x-client-current-telemetry, x-client-last-telemetry'
var allowedMethods = enablePasswordChange ? 'GET, POST, PUT, DELETE, OPTIONS' : 'GET, POST, DELETE, OPTIONS'
var exposedHeaders = 'Retry-After, client-request-id, x-ms-request-id, x-ms-clitelem'

resource frontDoorProfile 'Microsoft.Cdn/profiles@2024-09-01' existing = {
  name: frontDoorProfileName
}

resource frontDoorRuleSet 'Microsoft.Cdn/profiles/ruleSets@2024-09-01' = {
  name: 'PasskeyCorsRuleSet'
  parent: frontDoorProfile
}

resource requestBoundary 'Microsoft.Cdn/profiles/ruleSets/rules@2024-09-01' = {
  name: 'RequestBoundary'
  parent: frontDoorRuleSet
  properties: {
    order: 1
    conditions: []
    matchProcessingBehavior: 'Continue'
    actions: [
      {
        name: 'ModifyRequestHeader'
        parameters: {
          headerAction: 'Delete'
          headerName: 'Proxy-Authorization'
          value: ''
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
    ]
  }
}

resource responseBoundary 'Microsoft.Cdn/profiles/ruleSets/rules@2024-09-01' = {
  name: 'ResponseBoundary'
  parent: frontDoorRuleSet
  properties: {
    order: 2
    conditions: []
    matchProcessingBehavior: 'Continue'
    actions: [
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Delete'
          headerName: 'Access-Control-Allow-Origin'
          value: ''
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Delete'
          headerName: 'Access-Control-Allow-Credentials'
          value: ''
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Overwrite'
          headerName: 'Cache-Control'
          value: 'no-store'
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
      {
        name: 'ModifyResponseHeader'
        parameters: {
          // Append joins values without a delimiter, which would corrupt an existing Vary.
          headerAction: 'Overwrite'
          headerName: 'Vary'
          value: 'Origin'
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Overwrite'
          headerName: 'X-Content-Type-Options'
          value: 'nosniff'
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
    ]
  }
}

resource corsProxyRule 'Microsoft.Cdn/profiles/ruleSets/rules@2024-09-01' = {
  name: 'CORSRule'
  parent: frontDoorRuleSet
  properties: {
    order: 3
    conditions: [
      {
        name: 'RequestHeader'
        parameters: {
          operator: 'Equal'
          selector: 'Origin'
          matchValues: [
            corsAllowedOrigin
          ]
          typeName: 'DeliveryRuleRequestHeaderConditionParameters'
        }
      }
    ]
    actions: [
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Overwrite'
          headerName: 'Access-Control-Allow-Origin'
          value: corsAllowedOrigin
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Overwrite'
          headerName: 'Access-Control-Allow-Methods'
          value: allowedMethods
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Overwrite'
          headerName: 'Access-Control-Allow-Headers'
          value: allowedHeaders
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Overwrite'
          headerName: 'Access-Control-Expose-Headers'
          value: exposedHeaders
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
      {
        name: 'ModifyResponseHeader'
        parameters: {
          headerAction: 'Overwrite'
          headerName: 'Access-Control-Max-Age'
          value: '600'
          typeName: 'DeliveryRuleHeaderActionParameters'
        }
      }
    ]
  }
}

output frontDoorRuleSetId string = frontDoorRuleSet.id

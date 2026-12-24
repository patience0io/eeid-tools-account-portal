@description('The name of the Front Door profile resource')
param frontDoorProfileName string

@description('The External ID custom URL hostname')
param customDomain string

var customDomainHost = split(customDomain, '.')[0]
var customDomainZone = substring(customDomain, indexOf(customDomain, '.') + 1)

resource frontDoorProfile 'Microsoft.Cdn/profiles@2024-09-01' existing = {
  name: frontDoorProfileName
}

resource frontDoorCustomDomain 'Microsoft.Cdn/profiles/customDomains@2024-09-01' = {
  name: replace(customDomain, '.', '-')
  parent: frontDoorProfile
  properties: {
    hostName: customDomain
    tlsSettings: {
      certificateType: 'ManagedCertificate'
      minimumTlsVersion: 'TLS12'
    }
  }
}

output frontDoorCustomDomainId string = frontDoorCustomDomain.id
output customDomainValidationDnsTxtRecordDomain string = customDomainZone
output customDomainValidationDnsTxtRecordName string = '_dnsauth.${customDomainHost}'
output customDomainValidationDnsTxtRecordValue string = frontDoorCustomDomain.properties.validationProperties.validationToken
output customDomainValidationExpiry string = frontDoorCustomDomain.properties.validationProperties.expirationDate

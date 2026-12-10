output "resource_group" {
  value = azurerm_resource_group.main.name
}

output "acr_name" {
  description = "Pass to: az acr build --registry <acr_name> ..."
  value       = azurerm_container_registry.main.name
}

output "app_url" {
  value = "https://${azurerm_container_app.app.ingress[0].fqdn}"
}

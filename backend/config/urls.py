from django.contrib import admin
from django.urls import include, path

admin.site.site_header = "ScriptureAI administration"
admin.site.site_title = "ScriptureAI admin"
admin.site.index_title = "Plans, providers and usage"

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include("core.urls")),
]

from django.urls import path

from . import views

urlpatterns = [
    path("auth/register", views.register),
    path("auth/login", views.login),
    path("auth/logout", views.logout),
    path("me", views.me),
    path("v1/health", views.health),
    path("v1/identify", views.identify),
    path("v1/context", views.context_suggestions),
    path("v1/speech-token", views.speech_token),
]

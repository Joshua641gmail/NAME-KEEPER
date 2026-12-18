from rest_framework.authentication import TokenAuthentication


class BearerTokenAuthentication(TokenAuthentication):
    """Accepts `Authorization: Bearer <token>`, which is what the browser engine's BackendProvider sends."""
    keyword = "Bearer"

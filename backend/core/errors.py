from rest_framework.response import Response
from rest_framework.views import exception_handler


class APIProblem(Exception):
    """An error with an HTTP status, a stable machine code and a plain-language message."""

    def __init__(self, status, code, message, retry_after=None):
        super().__init__(message)
        self.status, self.code, self.message, self.retry_after = status, code, message, retry_after


def problem_response(p: APIProblem):
    r = Response({"error": p.message, "code": p.code}, status=p.status)
    if p.retry_after:
        r["Retry-After"] = str(int(p.retry_after))
    return r


def api_exception_handler(exc, context):
    if isinstance(exc, APIProblem):
        return problem_response(exc)
    resp = exception_handler(exc, context)
    if resp is not None and isinstance(resp.data, dict) and "detail" in resp.data:
        resp.data = {"error": str(resp.data["detail"]), "code": getattr(exc, "default_code", "error")}
    return resp

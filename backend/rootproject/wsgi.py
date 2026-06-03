"""
WSGI config for rootproject project.

It exposes the WSGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/5.2/howto/deployment/wsgi/
"""

import logging
import os

from django.conf import settings
from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "rootproject.settings")

application = get_wsgi_application()

if settings.DEBUG and not os.getenv("PROFILER"):
    import debugpy

    logger = logging.getLogger()
    DEBUGPY_PORT = int(os.environ.get("DEBUGPY_PORT_DJANGO", 5678))
    DEBUG_HOST = os.environ.get("DEBUGPY_HOST_DJANGO", "0.0.0.0")
    debugpy.listen((DEBUG_HOST, DEBUGPY_PORT))
    logger.warning(
        f"""
===========================
====== debugpy is ON ======
====== Host = {DEBUG_HOST} ======
====== Port = {DEBUGPY_PORT} ======
===========================
    """
    )

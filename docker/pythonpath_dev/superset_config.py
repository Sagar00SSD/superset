import os
from pathlib import Path
from dotenv import load_dotenv

# Load environment variables from .env file in superset folder
env_file = Path(__file__).parent.parent.parent / ".env"
load_dotenv(dotenv_path=env_file, override=False)

# Console logs to verify environment variables from .env file
# print(f"[CONFIG] Loading .env file from: {env_file}")
# print(f"[CONFIG] SUPERSET_SECRET_KEY: {os.getenv('SUPERSET_SECRET_KEY')}")
# print(f"[CONFIG] SUPERSET_DB_URI: {os.getenv('SUPERSET_DB_URI')}")
# print(f"[CONFIG] REDIS_HOST: {os.getenv('REDIS_HOST')}")
# print(f"[CONFIG] REDIS_PORT: {os.getenv('REDIS_PORT')}")
# print(f"[CONFIG] CELERY_BROKER_URL: {os.getenv('CELERY_BROKER_URL')}")
# print(f"[CONFIG] CELERY_RESULT_BACKEND: {os.getenv('CELERY_RESULT_BACKEND')}")

# Flask App Builder configuration
SECRET_KEY = os.getenv("SUPERSET_SECRET_KEY", "superset_key_1234")

# SQLAlchemy configuration
SQLALCHEMY_DATABASE_URI = os.getenv("SUPERSET_DB_URI", "postgresql+psycopg2://myuser:mypassword@localhost:5432/new_superset_b")
SQLALCHEMY_TRACK_MODIFICATIONS = False

# Redis configuration
REDIS_HOST = os.getenv("REDIS_HOST", "redis")
REDIS_PORT = int(os.getenv("REDIS_PORT", 6379))

# Celery configuration
class CeleryConfig:
    BROKER_URL = os.getenv("CELERY_BROKER_URL", f"redis://{REDIS_HOST}:{REDIS_PORT}/0")
    CELERY_IMPORTS = ("superset.sql_lab", "superset.tasks")
    CELERY_RESULT_BACKEND = os.getenv("CELERY_RESULT_BACKEND", f"redis://{REDIS_HOST}:{REDIS_PORT}/0")
    CELERYD_LOG_LEVEL = "INFO"
    CELERYD_PREFETCH_MULTIPLIER = 10
    CELERY_ACKS_LATE = True
    BROKER_CONNECTION_RETRY = True  # For Celery compatibility
    CELERY_ANNOTATIONS = {
        "sql_lab.get_sql_results": {"rate_limit": "100/s"},
        "email_reports.send": {"rate_limit": "1/s", "time_limit": 120, "soft_time_limit": 150, "ignore_result": True},
    }
    CELERYBEAT_SCHEDULE = {
        "email_reports.schedule_hourly": {
            "task": "email_reports.schedule_hourly",
            "schedule": 3600,
        },
        "cache-warmup-hourly": {
            "task": "cache-warmup",
            "schedule": 3600,  # hourly
            "kwargs": {
                "strategy_name": "top_n_dashboards",
                "top_n": 5,
                "since": "7 days ago",
            },
        },
    }
    # Set worker to retry connections (the older pre-Celery 5 approach)
    BROKER_CONNECTION_RETRY = True
    BROKER_CONNECTION_MAX_RETRIES = 10

CELERY_CONFIG = CeleryConfig

# Feature configuration
FEATURE_FLAGS = {
    "ALERT_REPORTS": True,
    "EMBEDDED_SUPERSET": True,
    "ENABLE_TEMPLATE_PROCESSING": True,
    "ENABLE_TEMPLATE_REMOVE_FILTERS": True,
    "SQLLAB_TEMPLATE_PROCESSOR_ENABLED": True,
}

# Caching configuration
CACHE_CONFIG = {
    'CACHE_TYPE': 'redis',
    'CACHE_DEFAULT_TIMEOUT': 300,
    'CACHE_KEY_PREFIX': 'superset_',
    'CACHE_REDIS_HOST': REDIS_HOST,
    'CACHE_REDIS_PORT': REDIS_PORT,
    'CACHE_REDIS_DB': 1,
}

DATA_CACHE_CONFIG = CACHE_CONFIG

# Database connection pooling
DB_POOL_SIZE = 10
DB_POOL_TIMEOUT = 30
SAMPLES_ROW_LIMIT = 5000
DB_POOL_RECYCLE = 3600
SQLLAB_TIMEOUT = 300
SQLLAB_ASYNC_TIME_LIMIT_SEC = 300

# Enable Jinja template processing
ENABLE_TEMPLATE_PROCESSING = True

# SQL Lab specific configurations
SQLLAB_TEMPLATE_PROCESSOR_ENABLED = True
ENABLE_TEMPLATE_REMOVE_FILTERS = True

from custom_user_model import CustomSecurityManager
CUSTOM_SECURITY_MANAGER = CustomSecurityManager

from custom_template_processor import CustomTemplateProcessor
JINJA_CONTEXT_ADDONS = {
    "cmis_id": lambda: CustomTemplateProcessor().cmis_id(),
    "attendance_id": lambda: CustomTemplateProcessor().attendance_id(),
    "ticket_id": lambda: CustomTemplateProcessor().ticket_id(),
    "ichat_id": lambda: CustomTemplateProcessor().ichat_id(),
    "mobilizer_id": lambda: CustomTemplateProcessor().mobilizer_id(),
    "mentoring_id": lambda: CustomTemplateProcessor().mentoring_id(),
    "quiz_id": lambda: CustomTemplateProcessor().quiz_id(),
    "cmis_user_id": lambda: CustomTemplateProcessor().cmis_user_id(),
    "cmis_member_id": lambda: CustomTemplateProcessor().cmis_member_id(),
    "attendance_username": lambda: CustomTemplateProcessor().attendance_username(),
    "mobilizer_user_id": lambda: CustomTemplateProcessor().mobilizer_user_id(),
    "mentoring_user_id": lambda: CustomTemplateProcessor().mentoring_user_id(),
    "current_user_roles": lambda: CustomTemplateProcessor().user_roles(),
    "has_role": lambda role_name: CustomTemplateProcessor().has_role(role_name),
    "current_user_cmis_role_ids": lambda: CustomTemplateProcessor().current_user_cmis_role_ids(),
}

# Budget Report Service Configuration
# Use Docker service name since both are on the same network (metabase_default)
BUDGET_REPORT_SERVICE_URL = os.getenv(
    "BUDGET_REPORT_SERVICE_URL",
    "http://budget_report_service:3000",  # Docker service name
)
BUDGET_REPORT_SERVICE_ENABLED = os.getenv("BUDGET_REPORT_SERVICE_ENABLED", "true").lower() == "true"

# Custom Logo and Favicon Configuration
APP_NAME = "Anudip"
APP_ICON = "/static/assets/images/logo.png"
FAVICONS = [{"href": "/static/assets/images/logo.png"}]

# Content Security Policy Configuration
# Override CSP to allow unsafe-eval (needed for webpack) and Google Fonts
TALISMAN_CONFIG = {
    "content_security_policy": {
        "base-uri": ["'self'"],
        "default-src": ["'self'"],
        "img-src": [
            "'self'",
            "blob:",
            "data:",
            "https://apachesuperset.gateway.scarf.sh",
            "https://static.scarf.sh/",
            "ows.terrestris.de",
        ],
        "worker-src": ["'self'", "blob:"],
        "connect-src": [
            "'self'",
            "https://api.mapbox.com",
            "https://events.mapbox.com",
        ],
        "object-src": "'none'",
        "style-src": [
            "'self'",
            "'unsafe-inline'",
            "https://fonts.googleapis.com",  # Allow Google Fonts
        ],
        "style-src-elem": [
            "'self'",
            "'unsafe-inline'",
            "https://fonts.googleapis.com",  # Allow Google Fonts for style elements
        ],
        "font-src": [
            "'self'",
            "https://fonts.gstatic.com",  # Allow Google Fonts
            "data:",
        ],
        "script-src": ["'self'", "'strict-dynamic'", "'unsafe-eval'"],  # Allow unsafe-eval for webpack
    },
    "content_security_policy_nonce_in": ["script-src"],
    "force_https": False,
    "session_cookie_secure": False,
}

EXTRA_CATEGORICAL_COLOR_SCHEMES = [
    {
        "id": "anudipVisualizationColors",
        "description": "Anudip Theme Palette",
        "label": "Anudip Theme",
        "isDefault": False,
        "colors": [
            "#09a4a2", "#0bcbc6", "#5e9699", "#90bab9", "#cbdfdf",
            "#497473", "#c4fcfb"
        ]
    },
    {
        "id": "gaugeIntervalColors",
        "description": "Poor → Fair → Good → Excellent. High contrast for clear visibility.",
        "label": "Gauge (Poor → Excellent)",
        "isDefault": False,
        "colors": [
            "#c62828",  # Poor – strong red
            "#f9a825",  # Fair – golden amber (clear jump from red)
            "#2e7d32",  # Good – solid green (clear jump from amber)
            "#1565c0",  # Excellent – strong blue (clear jump from green)
        ]
    },
    {
        "id": "gaugeIntervalColorsNew",
        "description": "Poor → Fair → Good → Excellent. High contrast for clear visibility.",
        "label": "Gauge (Poor to Excellent)",
        "isDefault": False,
        "colors": [
            "#E74C3C", "#E67E22", "#F1C40F", "#27AE60", "#2980B9"
        ]
    },
    {
        "id": "pastelInkFriendly",
        "description": (
            "Funnel-aligned: middle three (blue / green / orange) unchanged. First colour is a light warm "
            "coral (not dark rust, not teal) so it stays clearly separate from royal blue and keeps bold "
            "black labels legible and attractive on the fill. Bottom purple stays lifted."
        ),
        "label": "Vibrant (ink-friendly)",
        "isDefault": False,
        "colors": [
            # 1 — light coral / deep orange 200: warm, not dark; black text pops vs #BF360C rust
            "#FFAB91",
            # 2–4 — anchor trio (Enrolled / Trained / Placed)
            "#2A69B1",
            "#00B01D",
            "#FF7F00",
            # 5 — lighter purple than #9C44C0 so it does not read as a heavy/dark cap vs middle
            "#BA68C8",
            # 6–12 — extras; similar fill strength, no duplicate of slot 1
            "#EC407A",
            "#039BE5",
            "#689F38",
            "#5D4037",
            "#9575CD",
            "#00ACC1",
            "#7E57C2",
        ],
    },
    {
        "id": "budgetExpenseColors",
        "description": (),
        "label": "Budget Expense Colors",
        "isDefault": False,
        "colors": [
            "#439464", "#b63941"
        ],
    },
    {
        "id": "expenseBudgetColors",
        "description": (),
        "label": "Expense Budget Colors",
        "isDefault": False,
        "colors": [
            "#b63941", "#439464"
        ],
    },
]
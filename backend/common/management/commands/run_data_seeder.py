from typing import Any

from django.conf import settings
from django.core.management import CommandError
from django.core.management.base import BaseCommand, CommandParser

from common.seed_data import create_seed_data


class Command(BaseCommand):
    help = "Add / seed the DB with testing data"  # noqa: A003

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("auto_confirm", nargs="?", type=bool, default=False)

    def handle(self, *args: Any, **options: Any):
        if settings.RUNTIME_ENV != "dev":
            raise CommandError("Data seeding is disabled outside of dev mode")

        if not options["auto_confirm"]:
            print(
                "\n\n🚨 DO NOT USE IN PRODUCTION 🚨\n\n"
                "This will add mock data to the database.\n"
                "Are you sure you want to continue? (y/n)"
            )
            if input().lower() != "y":
                print("Aborting...")
                return

        create_seed_data()

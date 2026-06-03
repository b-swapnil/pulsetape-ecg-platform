from django.core.validators import MinValueValidator
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("common", "0005_clinic_configured_session_duration"),
    ]

    operations = [
        migrations.AlterField(
            model_name="clinic",
            name="configured_session_duration_in_hours",
            field=models.FloatField(default=336, validators=[MinValueValidator(0.1)]),
        ),
        migrations.AlterField(
            model_name="device",
            name="configured_session_duration_in_hours",
            field=models.FloatField(
                blank=True, default=None, null=True, validators=[MinValueValidator(0.1)]
            ),
        ),
        migrations.AlterField(
            model_name="historicalclinic",
            name="configured_session_duration_in_hours",
            field=models.FloatField(default=336, validators=[MinValueValidator(0.1)]),
        ),
        migrations.AlterField(
            model_name="historicaldevice",
            name="configured_session_duration_in_hours",
            field=models.FloatField(
                blank=True, default=None, null=True, validators=[MinValueValidator(0.1)]
            ),
        ),
    ]

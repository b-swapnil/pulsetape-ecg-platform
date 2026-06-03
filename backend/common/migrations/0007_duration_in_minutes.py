from django.core.validators import MinValueValidator
from django.db import migrations, models


def convert_duration_hours_to_minutes(apps, schema_editor):
    model_field_pairs = [
        ("Clinic", "configured_session_duration_in_hours"),
        ("HistoricalClinic", "configured_session_duration_in_hours"),
        ("Device", "configured_session_duration_in_hours"),
        ("HistoricalDevice", "configured_session_duration_in_hours"),
    ]

    for model_name, field_name in model_field_pairs:
        model = apps.get_model("common", model_name)
        for obj in model.objects.all():
            value = getattr(obj, field_name)
            if value is None:
                continue
            minutes = max(1, int(round(float(value) * 60)))
            setattr(obj, field_name, minutes)
            obj.save(update_fields=[field_name])


def noop_reverse(apps, schema_editor):
    # Reverse conversion is intentionally omitted.
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("common", "0006_decimal_session_duration"),
    ]

    operations = [
        migrations.RunPython(convert_duration_hours_to_minutes, noop_reverse),
        migrations.AlterField(
            model_name="clinic",
            name="configured_session_duration_in_hours",
            field=models.IntegerField(default=20160, validators=[MinValueValidator(1)]),
        ),
        migrations.AlterField(
            model_name="device",
            name="configured_session_duration_in_hours",
            field=models.IntegerField(
                blank=True, default=None, null=True, validators=[MinValueValidator(1)]
            ),
        ),
        migrations.AlterField(
            model_name="historicalclinic",
            name="configured_session_duration_in_hours",
            field=models.IntegerField(default=20160, validators=[MinValueValidator(1)]),
        ),
        migrations.AlterField(
            model_name="historicaldevice",
            name="configured_session_duration_in_hours",
            field=models.IntegerField(
                blank=True, default=None, null=True, validators=[MinValueValidator(1)]
            ),
        ),
    ]

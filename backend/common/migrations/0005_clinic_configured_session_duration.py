from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("common", "0004_add_device_ecg_sample_rate"),
    ]

    operations = [
        migrations.AddField(
            model_name="clinic",
            name="configured_session_duration_in_hours",
            field=models.IntegerField(default=336),
        ),
        migrations.AddField(
            model_name="historicalclinic",
            name="configured_session_duration_in_hours",
            field=models.IntegerField(default=336),
        ),
    ]

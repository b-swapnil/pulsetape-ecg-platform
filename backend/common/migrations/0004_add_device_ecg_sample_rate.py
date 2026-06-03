from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("common", "0003_add_initial_report_models"),
    ]

    operations = [
        migrations.AddField(
            model_name="historicaldevice",
            name="ecg_sample_rate_hz",
            field=models.FloatField(null=False),
        ),
        migrations.AddField(
            model_name="device",
            name="ecg_sample_rate_hz",
            field=models.FloatField(null=False),
        ),
    ]

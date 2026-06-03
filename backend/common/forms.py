from django.contrib.auth.forms import UserCreationForm
from django.forms import EmailField, fields


class CustomUserCreationForm(UserCreationForm):
    email = fields.EmailField(required=True)
    first_name = fields.CharField(max_length=255, required=True)
    last_name = fields.CharField(max_length=255, required=True)

    class Meta(UserCreationForm.Meta):  # type: ignore
        fields = ("email", "first_name", "last_name")
        field_classes = {"email": EmailField}

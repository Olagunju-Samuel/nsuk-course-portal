import uuid
from django.conf import settings
from django.db import models
from django.utils import timezone


class TimeStampedModel(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class StudentProfile(TimeStampedModel):
    class Role(models.TextChoices):
        STUDENT = "student", "Student"
        ADMINISTRATOR = "administrator", "Administrator"

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        SUSPENDED = "suspended", "Suspended"

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="student_profile")
    full_name = models.CharField(max_length=180)
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.STUDENT)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    email_verified = models.BooleanField(default=False)
    faculty = models.ForeignKey("Faculty", null=True, blank=True, on_delete=models.SET_NULL, related_name="students")
    department = models.ForeignKey("Department", null=True, blank=True, on_delete=models.SET_NULL, related_name="students")
    academic_level = models.CharField(max_length=20, blank=True)


class Faculty(TimeStampedModel):
    name = models.CharField(max_length=180, unique=True)
    description = models.TextField(blank=True)
    status = models.CharField(max_length=20, default="active")


class Department(TimeStampedModel):
    faculty = models.ForeignKey(Faculty, on_delete=models.CASCADE, related_name="departments")
    name = models.CharField(max_length=180)
    abbreviation = models.CharField(max_length=30, blank=True)
    description = models.TextField(blank=True)
    status = models.CharField(max_length=20, default="active")

    class Meta:
        unique_together = (("faculty", "name"),)


class AcademicLevel(models.Model):
    name = models.CharField(max_length=20, unique=True)


class Semester(models.Model):
    name = models.CharField(max_length=50, unique=True)


class AcademicSession(TimeStampedModel):
    name = models.CharField(max_length=30, unique=True)
    status = models.CharField(max_length=20, default="active")


class Course(TimeStampedModel):
    code = models.CharField(max_length=30)
    title = models.CharField(max_length=240)
    faculty = models.ForeignKey(Faculty, on_delete=models.CASCADE, related_name="courses")
    department = models.ForeignKey(Department, on_delete=models.CASCADE, related_name="courses")
    description = models.TextField(blank=True)
    status = models.CharField(max_length=20, default="active")

    class Meta:
        unique_together = (("department", "code"),)


class CourseOffering(TimeStampedModel):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="offerings")
    academic_session = models.ForeignKey(AcademicSession, on_delete=models.CASCADE, related_name="offerings")
    level = models.CharField(max_length=20)
    semester = models.CharField(max_length=50)
    credit_units = models.PositiveSmallIntegerField(null=True, blank=True)
    publication_status = models.CharField(max_length=20, default="draft")


class AcademicResource(TimeStampedModel):
    class Category(models.TextChoices):
        COURSE_OUTLINE = "course_outline", "Course outline"
        COURSE_MATERIAL = "course_material", "Course material"
        LECTURE_NOTE = "lecture_note", "Lecture note"
        READING_MATERIAL = "reading_material", "Reading material"
        PAST_QUESTION = "past_question", "Past question"
        SOLUTION = "solution", "Solution"
        OTHER = "other", "Other"

    offering = models.ForeignKey(CourseOffering, on_delete=models.CASCADE, related_name="resources")
    title = models.CharField(max_length=240)
    category = models.CharField(max_length=30, choices=Category.choices)
    description = models.TextField(blank=True)
    publication_year = models.PositiveSmallIntegerField(null=True, blank=True)
    file = models.FileField(upload_to="academic-resources/")
    file_name = models.CharField(max_length=255)
    file_size = models.PositiveBigIntegerField(default=0)
    publication_status = models.CharField(max_length=20, default="draft")
    verification_status = models.CharField(max_length=20, default="unverified")
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="uploaded_resources")


class ResourceApproval(TimeStampedModel):
    resource = models.ForeignKey(AcademicResource, on_delete=models.CASCADE, related_name="approvals")
    administrator = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="resource_approvals")
    action = models.CharField(max_length=20)
    reason = models.TextField(blank=True)


class SubscriptionPlan(TimeStampedModel):
    class Scope(models.TextChoices):
        FACULTY = "faculty", "Faculty wide"
        DEPARTMENT = "department", "Department specific"
        INSTITUTION = "institution", "Institution wide"

    name = models.CharField(max_length=180)
    category = models.CharField(max_length=30)
    description = models.TextField(blank=True)
    price = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3, default="NGN")
    duration_days = models.PositiveIntegerField()
    scope = models.CharField(max_length=20, choices=Scope.choices)
    faculty = models.ForeignKey(Faculty, null=True, blank=True, on_delete=models.SET_NULL)
    department = models.ForeignKey(Department, null=True, blank=True, on_delete=models.SET_NULL)
    is_published = models.BooleanField(default=False)


class Subscription(TimeStampedModel):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending payment"
        ACTIVE = "active", "Active"
        EXPIRED = "expired", "Expired"
        CANCELLED = "cancelled", "Cancelled"
        REVOKED = "revoked", "Revoked"
        FAILED = "failed", "Failed payment"

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="subscriptions")
    plan = models.ForeignKey(SubscriptionPlan, on_delete=models.PROTECT, related_name="subscriptions")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    scope_snapshot = models.CharField(max_length=20)
    faculty_snapshot = models.ForeignKey(Faculty, null=True, blank=True, on_delete=models.SET_NULL)
    department_snapshot = models.ForeignKey(Department, null=True, blank=True, on_delete=models.SET_NULL)
    price_snapshot = models.DecimalField(max_digits=12, decimal_places=2)
    currency_snapshot = models.CharField(max_length=3)
    started_at = models.DateTimeField(null=True, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    payment_reference = models.CharField(max_length=100, unique=True)


class PaymentTransaction(TimeStampedModel):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        SUCCESSFUL = "successful", "Successful"
        FAILED = "failed", "Failed"
        REFUNDED = "refunded", "Refunded"
        DISPUTED = "disputed", "Disputed"

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="payments")
    subscription = models.ForeignKey(Subscription, on_delete=models.PROTECT, related_name="transactions")
    provider = models.CharField(max_length=30, default="paystack")
    reference = models.CharField(max_length=100, unique=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    provider_payload = models.JSONField(default=dict, blank=True)


class PaymentWebhookEvent(TimeStampedModel):
    provider = models.CharField(max_length=30)
    event_id = models.CharField(max_length=180, unique=True)
    reference = models.CharField(max_length=100, blank=True)
    payload = models.JSONField(default=dict)
    processed = models.BooleanField(default=False)


class PlatformSettings(TimeStampedModel):
    singleton = models.BooleanField(default=True, unique=True)
    site_name = models.CharField(max_length=180, default="NSUK Edu-Archive")
    contact_email = models.EmailField(blank=True)
    contact_phone = models.CharField(max_length=50, blank=True)
    address = models.TextField(blank=True, default="Nasarawa State University, Keffi, Nigeria")
    privacy_text = models.TextField(blank=True)
    copyright_text = models.CharField(max_length=240, default="NSUK Edu-Archive.")
    levels = models.JSONField(default=list, blank=True)
    semesters = models.JSONField(default=list, blank=True)
    max_file_size_mb = models.PositiveSmallIntegerField(default=25)


class AuditLog(TimeStampedModel):
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="audit_actions")
    action = models.CharField(max_length=100)
    entity_type = models.CharField(max_length=100)
    entity_id = models.CharField(max_length=100, blank=True)
    details = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)

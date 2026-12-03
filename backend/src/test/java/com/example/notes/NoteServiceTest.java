package com.example.notes;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.example.notes.model.Note;
import com.example.notes.repository.NoteRepository;
import com.example.notes.service.NoteService;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/**
 * Service-layer tests backed by a real in-memory H2 database via {@link DataJpaTest}.
 * Avoids Mockito (incompatible with Java 26 in this environment) and tests against
 * actual JPA persistence behavior.
 */
@DataJpaTest
class NoteServiceTest {

    @Autowired
    private NoteRepository repository;

    private NoteService service() {
        return new NoteService(repository);
    }

    @Test
    void listNotes_nullOrBlankUsesOrderedFindAll() {
        Note sample = new Note();
        sample.setTitle("Sample");
        sample.setContent("Content");
        repository.save(sample);

        assertThat(service().listNotes(null)).containsExactly(sample);
        assertThat(service().listNotes("   ")).containsExactly(sample);
    }

    @Test
    void listNotes_nonBlankTrimsAndQueriesTitleAndContent() {
        Note match = new Note();
        match.setTitle("Spring Boot Notes");
        match.setContent("Learn Spring Boot");
        repository.save(match);

        List<Note> result = service().listNotes("  spring  ");
        assertThat(result).containsExactly(match);
    }

    @Test
    void fetchById_nullThrowsBadRequest_missingThrowsNotFound() {
        assertThatThrownBy(() -> service().fetchById(null))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> service().fetchById(99L))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void createNote_trimsAndSavesValidInput() {
        Note saved = service().createNote("  My Title  ", "  My Content  ");

        assertThat(saved.getId()).isNotNull();
        assertThat(saved.getTitle()).isEqualTo("My Title");
        assertThat(saved.getContent()).isEqualTo("My Content");
        assertThat(saved.getCreatedAt()).isNotNull();
        assertThat(saved.getUpdatedAt()).isNotNull();

        assertThat(repository.findById(saved.getId())).isPresent();
    }

    @Test
    void createNote_rejectsNullBlankAndOversizedFieldsWithoutSaving() {
        assertThatThrownBy(() -> service().createNote(null, "Content"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> service().createNote("   ", "Content"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> service().createNote("a".repeat(151), "Content"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> service().createNote("Title", null))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> service().createNote("Title", "   "))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThat(repository.count()).isZero();
    }

    @Test
    void updateNote_advancesUpdatedAtMonotonically() {
        Note created = service().createNote("Old", "Old body");
        Instant initialUpdatedAt = created.getUpdatedAt();

        // Small delay to ensure clock advances enough for millisecond precision
        try {
            Thread.sleep(5);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }

        Note updated = service().updateNote(created.getId(), "  New  ", "  New body  ");
        assertThat(updated.getTitle()).isEqualTo("New");
        assertThat(updated.getContent()).isEqualTo("New body");
        assertThat(updated.getUpdatedAt()).isAfter(initialUpdatedAt);
    }

    @Test
    void updateNote_rejectsMissingNote() {
        assertThatThrownBy(() -> service().updateNote(999L, "Title", "Content"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void updateNote_rejectsInvalidFields() {
        Note created = service().createNote("Valid", "Body");

        assertThatThrownBy(() -> service().updateNote(created.getId(), null, "Content"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThatThrownBy(() -> service().updateNote(created.getId(), "Title", null))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        // Backend unchanged after failed update
        Note unchanged = repository.findById(created.getId()).orElseThrow();
        assertThat(unchanged.getTitle()).isEqualTo("Valid");
        assertThat(unchanged.getContent()).isEqualTo("Body");
    }

    @Test
    void removeNote_deletesExistingEntity() {
        Note created = service().createNote("To Delete", "Gone soon");

        service().removeNote(created.getId());

        assertThat(repository.findById(created.getId())).isEmpty();
    }

    @Test
    void removeNote_rejectsMissingNote() {
        assertThatThrownBy(() -> service().removeNote(999L))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }
}
